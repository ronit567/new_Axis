import { useCallback, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import * as SecureStore from 'expo-secure-store'
import { isPasswordAcceptable } from '../lib/password'
import { supabase } from '../lib/supabase'
import { signOut } from '../providers/QueryProvider'

const PENDING = 'axis.pending-signup'
const DISCARD = 'axis.discard-pending-signup'

function storage(): typeof import('@react-native-async-storage/async-storage').default {
  return require('@react-native-async-storage/async-storage').default
}

// During account recovery the keychain may refuse both reads and deletes.
// A non-secret flag keeps that registration cancelled until deletion succeeds.
export async function discardStoredSignup() {
  try {
    await SecureStore.deleteItemAsync(PENDING)
  } catch {
    await storage().setItem(DISCARD, '1')
    return
  }
  await storage().removeItem(DISCARD)
}

type Registration = { email: string; fullName?: string }
export type SignupForm = Registration & { password?: string }
type Pending = SignupForm & {
  session?: Session
  passwordSet?: boolean
  nameSet?: boolean
  othersEnded?: boolean
}

export type SignupState = { email: string; confirmed: boolean; needsPassword: boolean }

function matches(email: string, session: Session) {
  return email.toLowerCase() === session.user.email?.toLowerCase()
}

export async function readSignup(): Promise<Registration | null> {
  const saved = await SecureStore.getItemAsync(PENDING)
  if (!saved) return null
  if (await storage().getItem(DISCARD)) {
    await discardStoredSignup()
    return null
  }
  const { email, fullName } = JSON.parse(saved)
  return { email, fullName }
}

// The auth SDK emits SIGNED_IN before verifyOtp resolves and USER_UPDATED
// during each write. Keep all those sessions here until setup completes.
export function useSignup(admit: (session: Session) => void) {
  const current = useRef<Pending | null>(null)
  const running = useRef(false)
  const [editSignup, setEditSignup] = useState<(() => SignupForm) | null>(null)
  const clearSignupForm = useCallback(() => setEditSignup(null), [])
  const [signup, setSignup] = useState<SignupState | null>(null)

  const publish = useCallback((pending: Pending | null) => {
    current.current = pending
    setSignup(pending && {
      email: pending.email,
      confirmed: !!pending.session,
      needsPassword: !pending.password && !pending.passwordSet,
    })
  }, [])

  const begin = useCallback(async (email: string, password: string, fullName?: string) => {
    // Only non-secret fields survive a restart.
    await SecureStore.setItemAsync(PENDING, JSON.stringify({ email, fullName }))
    await storage().removeItem(DISCARD)
    publish({ email, fullName, password })
  }, [publish])

  const hold = useCallback((session: Session | null, restored?: Registration | null) => {
    const pending: Pending | null = current.current ?? restored ?? null
    if (!pending) return false
    pending.session = session && matches(pending.email, session) ? session : undefined
    if (!pending.session) {
      pending.passwordSet = false
      pending.nameSet = false
      pending.othersEnded = false
    }
    publish(pending)
    return true
  }, [publish])

  const cancelSignup = useCallback(async () => {
    if (running.current) return
    const pending = current.current
    const confirmed = !!pending?.session
    if (confirmed) await signOut()
    await SecureStore.deleteItemAsync(PENDING)
    if (pending && !confirmed) {
      // Only the mounted form consumes this in-memory copy, never navigation.
      const { email, fullName, password } = pending
      setEditSignup(() => () => ({ email, fullName, password }))
    }
    publish(null)
  }, [publish])

  const verifyOtp = useCallback(async (email: string, token: string, replacement?: string) => {
    const pending = current.current
    if (!pending || pending.email !== email) throw new Error('Please start sign-up again.')
    if (running.current) return
    running.current = true
    try {
      const password = replacement || pending.password
      if (!pending.passwordSet && (!password || !isPasswordAcceptable(password))) {
        throw new Error('Enter a password to continue.')
      }
      if (!pending.session) {
        const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'signup' })
        if (error) throw error
        if (!data.session || !matches(email, data.session)) throw new Error('Please verify your email again.')
        pending.session = data.session
        publish(pending)
      }
      if (!pending.passwordSet && password) {
        const { error } = await supabase.auth.updateUser({ password })
        if (error && error.code !== 'same_password') throw error
        pending.passwordSet = true
        pending.password = undefined
        publish(pending)
      }
      if (!pending.session) throw new Error('Please verify your email again.')
      try {
        if (pending.fullName && !pending.nameSet) {
          const { error } = await supabase.auth.updateUser({ data: { full_name: pending.fullName } })
          if (error) throw error
          pending.nameSet = true
        }
      } finally {
        if (pending.session && !pending.othersEnded) {
          const { error } = await supabase.auth.signOut({ scope: 'others' })
          if (error) throw error
          pending.othersEnded = true
        }
      }
      if (!pending.session) throw new Error('Please verify your email again.')
      await SecureStore.deleteItemAsync(PENDING)
      publish(null)
      admit(pending.session)
    } finally {
      running.current = false
    }
  }, [admit, publish])

  return { signup, begin, hold, cancelSignup, verifyOtp, editSignup, clearSignupForm }
}
