// Device-side push credentials, kept in the OS keychain/keystore.
//
// Two records:
//   installation  what this device is registered as right now, and for whom.
//   revocations   registrations this device still has to detach on the server
//                 (sign-out that could not reach the network, an old token
//                 after rotation, a registration that finished after sign-out).
//
// The capability is the proof revoke_push_installation() (0056) asks for, so it
// is a secret and lives in SecureStore. Revocations are split into small
// immutable chunks, with an index published only after every chunk is saved.

import * as SecureStore from 'expo-secure-store'
import type { PushPlatform } from './native'

export type InstallationCredentials = {
  userId: string
  installationId: string
  generation: number
  capability: string
  token: string
  platform: PushPlatform
}

export type RevokeIntent = {
  installationId: string
  generation: number
  capability: string
  createdAt: number
  attempts: number
  nextAttemptAt?: number
}

export type PushCredentialStore = {
  loadInstallation(): Promise<InstallationCredentials | null>
  saveInstallation(creds: InstallationCredentials): Promise<void>
  clearInstallation(): Promise<void>
  loadRevocations(): Promise<RevokeIntent[]>
  saveRevocations(intents: RevokeIntent[]): Promise<void>
}

export const MAX_REVOKE_INTENTS = 6

const INSTALLATION_KEY = 'axis.push.installation.v1'
const REVOCATIONS_KEY = 'axis.push.revocations.v1'
type RevocationIndex = { version: string; count: number }

function parseIndex(raw: string | null): RevocationIndex | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    return typeof value?.version === 'string' && /^[a-zA-Z0-9_-]+$/.test(value.version) &&
      Number.isSafeInteger(value.count) && value.count >= 0
      ? value : null
  } catch { return null }
}

function chunkKey(version: string, index: number): string {
  return `${REVOCATIONS_KEY}.${version}.${index}`
}

function isString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

function parseInstallation(raw: string | null): InstallationCredentials | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<InstallationCredentials>
    if (
      isString(v.userId) &&
      isString(v.installationId) &&
      typeof v.generation === 'number' &&
      isString(v.capability) &&
      isString(v.token) &&
      (v.platform === 'ios' || v.platform === 'android')
    ) {
      return v as InstallationCredentials
    }
  } catch {
    // corrupt entry: treated as absent
  }
  return null
}

function parseRevocations(raw: string | null): RevokeIntent[] {
  if (!raw) return []
  try {
    const list = JSON.parse(raw) as unknown
    if (!Array.isArray(list)) return []
    return list.filter(
      (v): v is RevokeIntent =>
        typeof v === 'object' &&
        v !== null &&
        isString((v as RevokeIntent).installationId) &&
        typeof (v as RevokeIntent).generation === 'number' &&
        isString((v as RevokeIntent).capability) &&
        typeof (v as RevokeIntent).createdAt === 'number' &&
        typeof (v as RevokeIntent).attempts === 'number',
    )
  } catch {
    return []
  }
}

export const secureCredentialStore: PushCredentialStore = {
  async loadInstallation() {
    return parseInstallation(await SecureStore.getItemAsync(INSTALLATION_KEY))
  },
  async saveInstallation(creds) {
    await SecureStore.setItemAsync(INSTALLATION_KEY, JSON.stringify(creds))
  },
  async clearInstallation() {
    await SecureStore.deleteItemAsync(INSTALLATION_KEY)
  },
  async loadRevocations() {
    const raw = await SecureStore.getItemAsync(REVOCATIONS_KEY)
    const index = parseIndex(raw)
    if (!index) return parseRevocations(raw) // legacy array
    const result: RevokeIntent[] = []
    for (let i = 0; i < index.count; i += 1) {
      const chunk = await SecureStore.getItemAsync(chunkKey(index.version, i))
      if (chunk === null) throw new Error('push: missing revocation chunk')
      const parsed = parseRevocations(chunk)
      let original: unknown
      try { original = JSON.parse(chunk) } catch { throw new Error('push: corrupt revocation chunk') }
      if (!Array.isArray(original) || parsed.length !== original.length) throw new Error('push: corrupt revocation chunk')
      result.push(...parsed)
    }
    return result
  },
  async saveRevocations(intents) {
    const previous = parseIndex(await SecureStore.getItemAsync(REVOCATIONS_KEY))
    const version = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`
    const count = Math.ceil(intents.length / MAX_REVOKE_INTENTS)
    for (let i = 0; i < count; i += 1) {
      await SecureStore.setItemAsync(chunkKey(version, i), JSON.stringify(intents.slice(i * MAX_REVOKE_INTENTS, (i + 1) * MAX_REVOKE_INTENTS)))
    }
    // Publishing the index is the only step that replaces the previous list.
    await SecureStore.setItemAsync(REVOCATIONS_KEY, JSON.stringify({ version, count }))
    if (previous) {
      for (let i = 0; i < previous.count; i += 1) {
        try { await SecureStore.deleteItemAsync(chunkKey(previous.version, i)) } catch { /* best effort */ }
      }
    }
  },
}
