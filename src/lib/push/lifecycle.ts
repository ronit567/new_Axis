// Push registration lifecycle: keeps "this device is registered for the
// signed-in account" true, and nothing more.
//
// Three rules carry the design (docs/PUSH_NOTIFICATIONS.md has the long form):
//
//  1. One thing at a time. Every operation runs on a single promise chain, so a
//     registration, a token rotation and a sign-out can never interleave their
//     reads and writes of the stored credentials.
//
//  2. A session epoch. setSession() and detachForSignOut() bump it
//     synchronously; an operation that started under an older epoch treats its
//     own result as void. A registration that completes after the user signed
//     out is therefore revoked, not saved — sign-out wins even when it cannot
//     wait for the network.
//
//  3. Revocation is durable. Detaching writes a revoke intent to SecureStore
//     before it touches the network, and intents are retried on every later
//     sync, signed in or not (the revoke RPC is granted to anon). Losing the
//     network at sign-out delays the cleanup; it does not lose it.
//
// Nothing here prompts for permission. sync() registers only when the OS
// already reports notifications as allowed.
//
// This module must not import AuthContext or QueryProvider: QueryProvider's
// signOut calls detachPushForSignOut().

import {
  getExpoPushToken,
  getPermission,
  isPushSupported,
  pushPlatform,
  type PushPermission,
  type PushPlatform,
} from './native'
import { secureCredentialStore, type InstallationCredentials, type PushCredentialStore, type RevokeIntent } from './credentials'
import { PushRepository, type PushRegistration, type RegisterInstallationInput } from '../../repositories/PushRepository'

export type PushLifecycleDeps = {
  native: {
    platform(): PushPlatform | null
    isSupported(): boolean
    getPermission(): Promise<PushPermission>
    getExpoPushToken(): Promise<string>
  }
  repo: {
    register(input: RegisterInstallationInput): Promise<PushRegistration>
    revoke(input: PushRegistration): Promise<boolean>
    confirm(input: PushRegistration): Promise<boolean>
  }
  store: PushCredentialStore
  now?: () => number
}

// undefined = not known yet (auth restoring, profile loading): do nothing.
// null      = signed out, a guest, or onboarding: no registration may exist.
// string    = this account, with a profile, is ready to receive pushes.
export type PushSessionState = string | null | undefined

export type SyncResult =
  | 'registered'
  | 'signed-out'
  | 'unknown'
  | 'unsupported'
  | 'not-permitted'
  | 'superseded'
  | 'failed'

// Retry indefinitely, with a capped delay to avoid repeatedly hitting an
// unavailable service while preserving the capability until acknowledged.
const RETRY_BASE_MS = 1000
const RETRY_MAX_MS = 60 * 60 * 1000

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('push: timed out')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export function createPushLifecycle(deps: PushLifecycleDeps) {
  const now = deps.now ?? Date.now
  let epoch = 0
  let session: PushSessionState = undefined
  let chain: Promise<unknown> = Promise.resolve()
  const volatile = new Map<string, PushRegistration>()

  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = chain.then(task, task)
    chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async function addIntent(reg: PushRegistration): Promise<void> {
    const intents = await deps.store.loadRevocations()
    if (
      intents.some(
        (i) => i.installationId === reg.installationId && i.generation === reg.generation,
      )
    ) {
      return
    }
    // Only what the revoke RPC needs: no token, no account id.
    intents.push({
      installationId: reg.installationId,
      generation: reg.generation,
      capability: reg.capability,
      createdAt: now(),
      attempts: 0,
    })
    await deps.store.saveRevocations(intents)
  }

  // Moves the stored installation into the revoke queue. The intent is written
  // before the installation is cleared, so a crash in between leaves the
  // credentials recoverable rather than lost.
  async function retireStored(creds: InstallationCredentials): Promise<void> {
    await addIntent(creds)
    await deps.store.clearInstallation()
  }

  async function flushIntents(): Promise<void> {
    const intents = await deps.store.loadRevocations()
    if (intents.length === 0) return
    const remaining: RevokeIntent[] = []
    for (const intent of intents) {
      if (intent.nextAttemptAt !== undefined && intent.nextAttemptAt > now()) {
        remaining.push(intent)
        continue
      }
      try {
        await deps.repo.revoke({
          installationId: intent.installationId,
          generation: intent.generation,
          capability: intent.capability,
        })
        // true or false, the server holds nothing for this intent any more.
      } catch {
        const attempts = intent.attempts + 1
        const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(attempts - 1, 12))
        remaining.push({ ...intent, attempts, nextAttemptAt: now() + delay })
      }
    }
    await deps.store.saveRevocations(remaining)
  }

  // Retain the proof in memory until it is either durably queued or acknowledged.
  // Even when SecureStore fails, try the revoke immediately.
  async function retireRegistration(reg: PushRegistration, saved: boolean): Promise<void> {
    const key = `${reg.installationId}:${reg.generation}`
    volatile.set(key, reg)
    try {
      await addIntent(reg)
      volatile.delete(key)
      if (saved) await deps.store.clearInstallation()
      await flushIntents()
    } catch {
      try {
        await deps.repo.revoke(reg)
        volatile.delete(key)
      } catch {
        // Retry the in-memory proof on the next sync while this process lives.
      }
    }
  }

  async function flushVolatile(): Promise<void> {
    for (const reg of [...volatile.values()]) await retireRegistration(reg, false)
  }

  async function runSync(): Promise<SyncResult> {
    const myEpoch = epoch
    const me = session
    const stale = () => epoch !== myEpoch

    if (me === undefined) return 'unknown'

    await flushVolatile()

    // Credentials stored for anyone but the current account are retired
    // first: a session that ended without our sign-out (expired refresh
    // token, account deleted elsewhere) still gets its device detached.
    let creds = await deps.store.loadInstallation()
    if (creds && creds.userId !== me) {
      await retireStored(creds)
      creds = null
    }
    try {
      await flushIntents()
    } catch {
      // retried next time
    }
    if (me === null) return 'signed-out'

    const platform = deps.native.platform()
    if (!platform || !deps.native.isSupported()) return 'unsupported'

    const permission = await deps.native.getPermission()
    if (stale()) return 'superseded'
    if (permission.status !== 'granted') {
      // Turned off in system Settings: stop the server queueing for a device
      // that will not show anything. Turning it back on re-registers on the
      // next foreground.
      if (creds) {
        await retireStored(creds)
        try {
          await flushIntents()
        } catch {
          // retried next time
        }
      }
      return 'not-permitted'
    }

    const token = await deps.native.getExpoPushToken()
    if (stale()) return 'superseded'

    const current = creds && creds.token === token ? creds : null
    const registration = await deps.repo.register({
      token,
      platform,
      installationId: creds?.installationId,
      capability: creds?.capability,
    })

    if (stale()) {
      await retireRegistration(registration, false)
      return 'superseded'
    }

    try {
      await deps.store.saveInstallation({ userId: me, token, platform, ...registration })
    } catch (error) {
      await retireRegistration(registration, false)
      throw error
    }
    if (stale()) {
      await retireRegistration(registration, true)
      return 'superseded'
    }
    let confirmed: boolean
    try {
      confirmed = await deps.repo.confirm(registration)
    } catch (error) {
      if (stale()) {
        await retireRegistration(registration, true)
        return 'superseded'
      }
      throw error
    }
    if (stale()) {
      await retireRegistration(registration, true)
      return 'superseded'
    }
    if (!confirmed) throw new Error('push: confirmation rejected')
    // A rotated token is a different installation row; detach the old one.
    if (creds && !current && creds.installationId !== registration.installationId) {
      await addIntent(creds)
      try {
        await flushIntents()
      } catch {
        // retried next time
      }
    }
    return 'registered'
  }

  return {
    // Called by the root hook whenever auth/profile readiness changes.
    setSession(next: PushSessionState): void {
      if (next === session) return
      epoch += 1
      session = next
    },

    currentSession(): PushSessionState {
      return session
    },

    // Reconcile with the current session and OS permission. Never prompts.
    // Never rejects: failures are reported as 'failed' and retried on the next
    // foreground.
    sync(): Promise<SyncResult> {
      return serialize(() => runSync().catch((): SyncResult => 'failed'))
    },

    // Called by the canonical signOut before the session is dropped. Bumps the
    // epoch first (so anything in flight is void), then — on the chain — queues
    // the revoke durably and tries it once while the session still exists.
    // Bounded: sign-out never waits longer than timeoutMs on push.
    async detachForSignOut(timeoutMs = 2500): Promise<void> {
      epoch += 1
      session = null
      const work = serialize(async () => {
        await flushVolatile()
        const creds = await deps.store.loadInstallation()
        if (creds) await retireStored(creds)
        await flushIntents()
      })
      try {
        await withTimeout(work, timeoutMs)
      } catch {
        // Offline or slow: the intent (or the stored credentials, if the chain
        // was still busy) survives, and the next sync finishes the job.
      }
    },

    flushRevocations(): Promise<void> {
      return serialize(() => flushIntents().catch(() => undefined))
    },
  }
}

export type PushLifecycle = ReturnType<typeof createPushLifecycle>

export const pushLifecycle: PushLifecycle = createPushLifecycle({
  native: {
    platform: pushPlatform,
    isSupported: isPushSupported,
    getPermission,
    getExpoPushToken,
  },
  repo: {
    register: (input) => PushRepository.registerInstallation(input),
    confirm: (input) => PushRepository.confirmInstallation(input),
    revoke: (input) => PushRepository.revokeInstallation(input),
  },
  store: secureCredentialStore,
})

// The hook QueryProvider's signOut calls. Never throws.
export function detachPushForSignOut(timeoutMs?: number): Promise<void> {
  return pushLifecycle.detachForSignOut(timeoutMs).catch(() => undefined)
}
