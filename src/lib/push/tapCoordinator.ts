// Turns a tapped push into navigation, once the app can actually navigate.
//
// A tap can arrive long before the app is ready for it: on a cold start the
// response exists before auth has restored, the profile has loaded, and the
// signed-in navigator has mounted. So a tap is validated, deduplicated and
// parked; every environment change (auth, profile, navigation state) offers it
// another chance to run. It runs once, and only for the account it was sent
// to.
//
// Pure apart from the injected effects, so the rules are unit-tested without
// React, native modules or a navigator.

import { parsePushPayload, type PushPayload } from './payload'
import type { PushResponse } from './native'
import type { MessagePushTarget } from '../../repositories/PushRepository'

export type ListingPushTarget = { open: 'listing'; listingId: string; notificationId: string }
export type PushTarget = MessagePushTarget | ListingPushTarget

export type TapEnvironment = {
  // Auth has finished restoring (signed in or not).
  authResolved: boolean
  // The signed-in account, set only once its profile has loaded — i.e. the
  // main signed-in navigator is the one being shown. Null when signed out, a
  // guest, onboarding, or still loading.
  readyUserId: string | null
  // navigationRef is ready AND the mounted group registers Chat.
  navigatorReady: boolean
}

export type TapCoordinatorDeps = {
  resolve(payload: PushPayload, userId: string): Promise<PushTarget | null>
  openChat(target: MessagePushTarget): void
  openListing?(target: ListingPushTarget, userId: string): void
  openFallback(): void
  // Called once a response has been consumed, so a remount does not replay it.
  consumed(): void
  now?: () => number
}

// A tap left waiting (signed out, say) is dropped after this long rather than
// firing out of nowhere much later.
export const PENDING_TAP_TTL_MS = 10 * 60 * 1000
const MAX_REMEMBERED_IDS = 50

type Pending = { id: string; payload: PushPayload; receivedAt: number }

export function createTapCoordinator(deps: TapCoordinatorDeps) {
  const now = deps.now ?? Date.now
  const seen: string[] = []
  let pending: Pending | null = null
  let env: TapEnvironment = { authResolved: false, readyUserId: null, navigatorReady: false }
  let busy = false

  function remember(id: string): boolean {
    if (seen.includes(id)) return false
    seen.push(id)
    if (seen.length > MAX_REMEMBERED_IDS) seen.shift()
    return true
  }

  async function process(): Promise<void> {
    if (busy || !pending) return
    if (now() - pending.receivedAt > PENDING_TAP_TTL_MS) {
      pending = null
      deps.consumed()
      return
    }
    if (!env.authResolved || !env.readyUserId) return

    // Meant for another account than the one signed in here: never routed,
    // never resolved (the lookup would only fail under RLS anyway).
    if (pending.payload.recipientId !== env.readyUserId) {
      pending = null
      deps.consumed()
      return
    }
    if (!env.navigatorReady) return

    const tap = pending
    const userId = env.readyUserId
    pending = null
    busy = true
    deps.consumed()
    try {
      let target: PushTarget | null = null
      try {
        target = await deps.resolve(tap.payload, userId)
      } catch {
        target = null
      }
      // The account changed while the lookup ran: drop the tap.
      if (env.readyUserId !== userId) return
      if (target && 'open' in target && deps.openListing) deps.openListing(target, userId)
      else if (target && !('open' in target)) deps.openChat(target)
      else deps.openFallback()
    } finally {
      busy = false
      // A newer tap may have arrived meanwhile.
      if (pending) void process()
    }
  }

  return {
    receive(response: PushResponse): void {
      if (!response.isDefaultAction) return
      if (!remember(response.id)) return
      const payload = parsePushPayload(response.data)
      if (!payload) {
        deps.consumed()
        return
      }
      // Newest tap wins.
      pending = { id: response.id, payload, receivedAt: now() }
      void process()
    },

    update(next: TapEnvironment): void {
      env = next
      void process()
    },

    hasPending(): boolean {
      return pending !== null
    },
  }
}

export type TapCoordinator = ReturnType<typeof createTapCoordinator>
