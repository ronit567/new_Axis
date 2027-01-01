import 'react-native-url-polyfill/auto'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import * as Crypto from 'expo-crypto'
import * as aesjs from 'aes-js'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '../types/database'
import { createFetchWithTimeout } from './fetchWithTimeout'

// expo-secure-store caps a stored value at 2048 bytes, but a Supabase session
// (access JWT + refresh token + user object) routinely runs several KB and
// overflows that limit — silently breaking session persistence.
//
// LargeSecureStore keeps tokens encrypted at rest without hitting the cap: the
// bulky session ciphertext lives in AsyncStorage, while only a per-key AES-256
// key — which is tiny — is held in SecureStore (the device keychain/keystore).
class LargeSecureStore {
  private async encrypt(key: string, value: string): Promise<string> {
    const encryptionKey = Crypto.getRandomBytes(256 / 8)
    const cipher = new aesjs.ModeOfOperation.ctr(
      encryptionKey,
      new aesjs.Counter(1),
    )
    const encryptedBytes = cipher.encrypt(aesjs.utils.utf8.toBytes(value))

    await SecureStore.setItemAsync(key, aesjs.utils.hex.fromBytes(encryptionKey))

    return aesjs.utils.hex.fromBytes(encryptedBytes)
  }

  private async decrypt(key: string, value: string): Promise<string | null> {
    const encryptionKeyHex = await SecureStore.getItemAsync(key)
    if (!encryptionKeyHex) return null

    const cipher = new aesjs.ModeOfOperation.ctr(
      aesjs.utils.hex.toBytes(encryptionKeyHex),
      new aesjs.Counter(1),
    )
    const decryptedBytes = cipher.decrypt(aesjs.utils.hex.toBytes(value))

    return aesjs.utils.utf8.fromBytes(decryptedBytes)
  }

  async getItem(key: string): Promise<string | null> {
    const encrypted = await AsyncStorage.getItem(key)
    if (!encrypted) return null

    return this.decrypt(key, encrypted)
  }

  async setItem(key: string, value: string): Promise<void> {
    const encrypted = await this.encrypt(key, value)
    await AsyncStorage.setItem(key, encrypted)
  }

  async removeItem(key: string): Promise<void> {
    await AsyncStorage.removeItem(key)
    // Once the encrypted value is gone, an inaccessible key cannot restore it.
    // The next write to this slot replaces the key.
    await SecureStore.deleteItemAsync(key).catch(() => undefined)
  }
}

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim()
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim()

// EXPO_PUBLIC_* vars are inlined at bundle time, so a missing value would
// otherwise surface as a cryptic "supabaseUrl is required" crash on the first
// import. Fail loudly with a fix instead. EAS release builds never get this
// far: app.config.js refuses to build them without these values.
if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase environment variables. Copy .env.example to .env and set ' +
      'EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY, then restart the Expo dev server.'
  )
}

// Match the SDK default so upgrades keep the existing encrypted session.
const storageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`
const storage = new LargeSecureStore()

export async function clearDeviceSession() {
  await supabase.auth.stopAutoRefresh()
  try {
    await Promise.all(['', '-user', '-code-verifier'].map(suffix => storage.removeItem(storageKey + suffix)))
    // With no token to revoke, this emits SIGNED_OUT without another HTTP request.
    await supabase.auth.signOut({ scope: 'local' })
  } finally {
    if (AppState.currentState === 'active') await supabase.auth.startAutoRefresh()
  }
}

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage,
    storageKey,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  // Every request (database, auth, storage) gives up rather than hanging; see
  // fetchWithTimeout. Realtime is a websocket and is not affected.
  global: {
    fetch: createFetchWithTimeout(),
    // The notification feed supports a type older Axis clients cannot render.
    headers: { 'X-Client-Info': 'axis-search-alerts/1' },
  },
})

// autoRefreshToken schedules background timers to keep the access token fresh so
// a session survives cold starts and long foreground stretches. Those timers
// should only run while the app is foregrounded — Supabase's RN guidance is to
// drive them off AppState (this also silences the "no active AppState" warning).
AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    supabase.auth.startAutoRefresh()
  } else {
    supabase.auth.stopAutoRefresh()
  }
})
