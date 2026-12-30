import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Session, User } from '@supabase/supabase-js';
import { clearDeviceSession, supabase } from '../lib/supabase';
import { setViewer, signOut } from '../providers/QueryProvider';
import { discardStoredSignup, readSignup, saveSignup, useSignup, type SignupState, type SignupReturn } from './useSignup';
import { restoreSession } from '../lib/restoreSession';

/**
 * Outcome of a sign-up attempt, so the caller can route correctly instead of
 * blindly navigating to the verify screen:
 * - `verify`    — new account created; a confirmation code was sent, go verify.
 * - `signed-in` — the project auto-confirms emails, so a session already exists
 *                 and the navigator swaps to the app on its own (no navigation).
 * - `exists`    — the email is already registered; Supabase returns an
 *                 obfuscated user with no identities and sends no code.
 */
export type SignUpResult = 'verify' | 'signed-in' | 'exists';

type AuthContextValue = {
  /** Single source of truth for which experience to show — derives from the session. */
  isSignedIn: boolean;
  session: Session | null;
  user: User | null;
  /** True while the persisted session is being restored on launch. */
  loading: boolean;
  /**
   * Browsing signed out (App Review Guideline 5.1.1(v): products must be
   * viewable without an account). Set by the Welcome screen's "Browse without
   * an account"; the navigator then shows the feed, search and listing detail,
   * and every account-based action asks the guest to sign in instead (see
   * useAccountGate). Never true while signed in. Not persisted — a relaunch
   * starts at Welcome — and ended by the next sign-in, so a later sign-out
   * returns to Welcome too.
   */
  isGuest: boolean;
  browseAsGuest: () => void;
  /** Signed in or browsing as a guest: whoever may read the public listings. */
  canBrowse: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, fullName?: string) => Promise<SignUpResult>;
  verifyOtp: (email: string, token: string, password?: string) => Promise<void>;
  signup: SignupState | null;
  cancelSignup: (action?: 'recover') => Promise<void>;
  signupReturn: SignupReturn | null;
  clearSignupReturn: () => void;
  restoreFailed: boolean;
  retryRestore: () => void;
  continueSignedOut: () => Promise<void>;
  resend: (email: string) => Promise<void>;
  /** Emails a recovery code. Silent on unknown addresses — see below. */
  requestPasswordReset: (email: string) => Promise<void>;
  /** Redeems a recovery code. On success the user is SIGNED IN. */
  verifyPasswordResetOtp: (email: string, token: string) => Promise<void>;
  /** Sets a new password for the currently signed-in user. */
  updatePassword: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

// Auth actions close only over module singletons (supabase, and — for
// signOut, imported above — queryClient), so they're defined once at module
// scope rather than rebuilt on every render.

async function signIn(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signUp(
  email: string,
  password: string,
  fullName?: string,
): Promise<SignUpResult> {
  // full_name rides in as user metadata so SetupProfile can prefill the name
  // it needs to write `profiles.name` — otherwise the name typed here would
  // be lost by the time the onboarding gate reaches SetupProfile.
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: fullName ? { data: { full_name: fullName } } : undefined,
  });
  if (error) throw error;
  // Auto-confirm projects return a live session; onAuthStateChange will swap
  // the navigator, so the caller must not navigate to VerifyEmail.
  if (data.session) return 'signed-in';
  // Anti-enumeration: an already-registered email comes back with a user whose
  // identities array is empty and no confirmation email is sent.
  if (data.user && data.user.identities?.length === 0) return 'exists';
  return 'verify';
}

async function resend(email: string): Promise<void> {
  const { error } = await supabase.auth.resend({ type: 'signup', email });
  if (error) throw error;
}

// Sends a recovery email. Supabase deliberately does NOT error on an unknown
// address (anti-enumeration: erroring would let anyone probe which emails have
// accounts), so a resolved promise means "sent if that account exists" — never
// "that account exists". The UI must not claim an email was definitely sent.
async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  if (error) throw error;
}

// type: 'recovery' — the signup OTP type would reject a recovery token. A
// successful call establishes a session, which is what authorises the
// updatePassword() that must follow it.
async function verifyPasswordResetOtp(email: string, token: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({ email, token, type: 'recovery' });
  if (error) throw error;
}

async function updatePassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

// The offline-safe signOut (global call with a local-only fallback, then a
// query-cache clear) is defined in QueryProvider — it owns queryClient, and
// its 401 handler needs to call this exact function too, so a 401 while
// offline gets the same guarantee-cleared treatment as an explicit sign-out.
// Re-exported here as part of the public auth API.
export { signOut };

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [guest, setGuest] = useState(false);
  const browseAsGuest = useCallback(() => setGuest(true), []);

  const [attempt, setAttempt] = useState(0);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const retryRestore = useCallback(() => {
    setLoading(true);
    setRestoreFailed(false);
    setAttempt(n => n + 1);
  }, []);
  const apply = useCallback((next: Session | null) => {
    setViewer(next?.user.id ?? null);
    if (next) setGuest(false);
    setSession(next);
  }, []);
  const { signup, begin, hold, cancelSignup, verifyOtp, signupReturn, clearSignupReturn } = useSignup(apply);
  const register = useCallback(async (email: string, password: string, fullName?: string) => {
    const result = await signUp(email, password, fullName);
    if (result === 'verify') await begin(email, password, fullName);
    return result;
  }, [begin]);

  const ready = useRef(false);
  const continueSignedOut = useCallback(async () => {
    setLoading(true);
    try {
      await clearDeviceSession();
      await discardStoredSignup();
      apply(null);
      ready.current = true;
      setRestoreFailed(false);
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    let active = true;
    ready.current = false;
    let latest: Session | null | undefined;
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (!active || event === 'INITIAL_SESSION') return;
      if (!ready.current) latest = next;
      else if (!hold(next)) apply(next);
    });

    Promise.allSettled([readSignup(), restoreSession(() => supabase.auth.getSession())])
      .then(async ([pending, restored]) => {
        if (!active) return;
        if (restored.status === 'rejected') throw restored.reason;
        const next = latest === undefined ? restored.value : latest;
        // An unreadable registration must never release a restored session.
        if (next && pending.status === 'rejected') throw pending.reason;
        const registration = pending.status === 'fulfilled' ? pending.value : null;
        if (next?.user.email && registration && next.user.email.toLowerCase() !== registration.email.toLowerCase()) {
          await discardStoredSignup();
          if (!active) return;
          const newest = latest === undefined ? next : latest;
          if (newest?.user.email?.toLowerCase() === registration.email.toLowerCase()) {
            hold(newest, registration);
            ready.current = true;
            await saveSignup(registration);
            return;
          }
          apply(newest);
        } else if (!hold(next, registration)) {
          apply(next);
        }
        ready.current = true;
      })
      .catch(() => { if (active) setRestoreFailed(true); })
      .finally(() => { if (active) setLoading(false); });

    return () => {
      active = false;
      data.subscription.unsubscribe();
      setViewer(null);
    };
  }, [apply, hold, attempt]);

  const value = useMemo<AuthContextValue>(
    () => ({
      isSignedIn: !!session,
      session,
      user: session?.user ?? null,
      loading,
      isGuest: guest && !session,
      browseAsGuest,
      canBrowse: !!session || guest,
      signIn,
      signUp: register,
      signup,
      cancelSignup,
      signupReturn,
      clearSignupReturn,
      restoreFailed,
      retryRestore,
      continueSignedOut,
      verifyOtp,
      resend,
      requestPasswordReset: email => requestPasswordReset(session ? session.user.email ?? '' : email),
      verifyPasswordResetOtp: (email, token) => verifyPasswordResetOtp(session ? session.user.email ?? '' : email, token),
      updatePassword,
      signOut,
    }),
    [session, loading, guest, browseAsGuest, register, signup, verifyOtp, cancelSignup, signupReturn, clearSignupReturn, restoreFailed, retryRestore, continueSignedOut],
  );

  return (
    <AuthContext.Provider value={value}>
      <React.Fragment key={session?.user.id ?? 'guest'}>{children}</React.Fragment>
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
