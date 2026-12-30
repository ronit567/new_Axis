import { act, renderHook, waitFor } from '@testing-library/react-native';
import { SignupReplyLost } from '../useSignup';
import { AuthProvider, useAuth } from '../AuthContext';

jest.mock('@react-native-async-storage/async-storage', () =>
  ({ default: require('@react-native-async-storage/async-storage/jest/async-storage-mock') }));

const email = 'alex@uwo.ca';
const password = 'Example123';
const session = { user: { id: 'user', email } };
let mockSession: typeof session | null;
let mockNotify: (event: string, data: unknown) => void;
let mockStored: string | null;
let mockLocked = false;
const mockWrite = jest.fn(async (_key, value) => { mockStored = value; });
const mockDelete = jest.fn(async () => { mockStored = null; });
const mockUpdate = jest.fn();
const mockEnd = jest.fn();
const mockVerify = jest.fn();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => {
    if (mockLocked) throw new Error('Keychain unavailable');
    return mockStored;
  },
  setItemAsync: (...args: [string, string]) => mockWrite(...args),
  deleteItemAsync: () => mockDelete(),
}));
jest.mock('../../lib/supabase', () => ({
  supabase: { auth: {
    signInWithPassword: async ({ email }: { email: string }) => {
      mockSession = { user: { id: 'user', email } };
      mockNotify('SIGNED_IN', mockSession);
      return { error: null };
    },
    signUp: async () => ({ data: { session: null, user: { identities: [{}] } }, error: null }),
    getSession: async () => ({ data: { session: mockSession }, error: null }),
    onAuthStateChange: (callback: typeof mockNotify) => {
      mockNotify = callback;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    },
    verifyOtp: () => mockVerify(),
    updateUser: (input: unknown) => mockUpdate(input),
    signOut: (options: unknown) => mockEnd(options),
  } },
}));

async function open() {
  const view = renderHook(useAuth, { wrapper: AuthProvider });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLocked = false;
  mockSession = null;
  mockStored = null;
  mockVerify.mockImplementation(async () => {
    mockSession = session;
    mockNotify('SIGNED_IN', session);
    return { data: { session }, error: null };
  });
  mockUpdate.mockImplementation(async () => {
    mockNotify('USER_UPDATED', session);
    return { error: null };
  });
  mockEnd.mockResolvedValue({ error: null });
});

it.each([null, { code: 'same_password' }])('finishes password, name and other sessions in order (%p)', async error => {
  const { result } = await open();
  mockUpdate.mockResolvedValueOnce({ error });
  await act(async () => {
    await result.current.signUp(email, password, 'Alex');
    await result.current.verifyOtp(email, '012345');
  });
  expect(mockUpdate.mock.calls).toEqual([[{ password }], [{ data: { full_name: 'Alex' } }]]);
  expect(mockEnd).toHaveBeenCalledWith({ scope: 'others' });
  expect(mockUpdate.mock.invocationCallOrder[1]).toBeLessThan(mockEnd.mock.invocationCallOrder[0]);
  expect(result.current.isSignedIn).toBe(true);
  expect(JSON.stringify(mockWrite.mock.calls)).not.toContain(password);
  expect(mockStored).toBeNull();
});

it('holds the session after a failed password update and retries without another code', async () => {
  const { result } = await open();
  mockUpdate.mockResolvedValueOnce({ error: new Error('try again') });
  await act(async () => {
    await result.current.signUp(email, password, 'Alex');
    await expect(result.current.verifyOtp(email, '012345')).rejects.toThrow('try again');
  });
  expect(result.current.isSignedIn).toBe(false);
  expect(result.current.user).toBeNull();
  expect(mockEnd).not.toHaveBeenCalled();
  await act(async () => result.current.verifyOtp(email, ''));
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(result.current.isSignedIn).toBe(true);
});

it.each([true, false])('asks again for a password after restart (code already accepted %p)', async confirmed => {
  const first = await open();
  await act(async () => { await first.result.current.signUp(email, password, 'Alex'); });
  first.unmount();
  if (confirmed) mockSession = session;
  const { result } = await open();
  expect(result.current.isSignedIn).toBe(false);
  expect(result.current.signup).toMatchObject({ email, confirmed, needsPassword: true });
  await act(async () => {
    await expect(result.current.verifyOtp(email, '012345')).rejects.toThrow(/password/i);
    await result.current.verifyOtp(email, '012345', 'Another123');
  });
  expect(mockUpdate).toHaveBeenNthCalledWith(1, { password: 'Another123' });
  expect(mockVerify).toHaveBeenCalledTimes(confirmed ? 0 : 1);
  expect(result.current.isSignedIn).toBe(true);
});

it('ends other sessions even if saving the name must be retried', async () => {
  const { result } = await open();
  mockUpdate.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: new Error('offline') });
  await act(async () => {
    await result.current.signUp(email, password, 'Alex');
    await expect(result.current.verifyOtp(email, '012345')).rejects.toThrow('offline');
  });
  expect(mockEnd).toHaveBeenCalledWith({ scope: 'others' });
  expect(result.current.isSignedIn).toBe(false);
  await act(async () => result.current.verifyOtp(email, ''));
  expect(mockUpdate.mock.calls.filter(([change]) => change.password)).toHaveLength(1);
  expect(result.current.isSignedIn).toBe(true);
});

it('does not reopen the form when signing out of a confirmed registration', async () => {
  mockStored = JSON.stringify({ email, fullName: 'Alex' });
  mockSession = session;
  const { result } = await open();
  mockEnd.mockImplementationOnce(async () => {
    mockNotify('SIGNED_OUT', null);
    return { error: null };
  });
  await act(async () => { await result.current.cancelSignup(); });
  expect(result.current.signupReturn).toBeNull();
  expect(result.current.signup).toBeNull();
});

it('restores the signed-in account when an older registration becomes readable', async () => {
  mockStored = JSON.stringify({ email: 'old@uwo.ca', fullName: 'Old' });
  mockLocked = true;
  const first = await open();
  expect(first.result.current).toMatchObject({ signup: null, isSignedIn: false });
  mockLocked = false;
  await act(async () => { await first.result.current.signIn(email, password); });
  expect(first.result.current.isSignedIn).toBe(true);
  first.unmount();

  const next = await open();
  expect(next.result.current).toMatchObject({ signup: null, isSignedIn: true, user: session.user });
  expect(mockStored).toBeNull();
});

it('still holds a matching registration when the email casing changes', async () => {
  mockStored = JSON.stringify({ email: email.toUpperCase() });
  mockSession = session;
  const next = await open();
  expect(next.result.current).toMatchObject({ signup: { confirmed: true }, isSignedIn: false });
  expect(mockStored).not.toBeNull();
});

it('closes a confirmed registration even when keychain cleanup must wait', async () => {
  mockStored = JSON.stringify({ email });
  mockSession = session;
  const first = await open();
  mockDelete.mockRejectedValueOnce(new Error('Keychain unavailable'));
  mockEnd.mockImplementationOnce(async () => {
    mockSession = null;
    mockNotify('SIGNED_OUT', null);
    return { error: null };
  });
  await act(async () => first.result.current.cancelSignup());
  expect(first.result.current).toMatchObject({ signup: null, signupReturn: null, isSignedIn: false });
  first.unmount();
  const next = await open();
  expect(next.result.current.signup).toBeNull();
  expect(mockStored).toBeNull();
});

it('blocks password setup until cancellation has finished', async () => {
  mockStored = JSON.stringify({ email });
  mockSession = session;
  const { result } = await open();
  let finish!: () => void;
  mockEnd.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }).then(() => ({ error: null })));
  await act(async () => {
    const closing = result.current.cancelSignup();
    await result.current.verifyOtp(email, '', password);
    finish();
    await closing;
  });
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(result.current.signup).toBeNull();
});

it('keeps verification available after a successful sign-up even if the keychain write fails', async () => {
  const { result } = await open();
  mockWrite.mockRejectedValueOnce(new Error('Keychain unavailable'));
  await act(async () => {
    await expect(result.current.signUp(email, password, 'Alex')).resolves.toBe('verify');
  });
  expect(result.current.signup).toMatchObject({ email, needsPassword: false });
  await act(async () => result.current.verifyOtp(email, '123456'));
  expect(mockUpdate).toHaveBeenCalledWith({ password });
  expect(result.current.isSignedIn).toBe(true);
});

it('offers recovery after relaunch when the verification reply was lost', async () => {
  const first = await open();
  mockVerify.mockRejectedValueOnce(new Error('Network request failed'));
  await act(async () => {
    await first.result.current.signUp(email, password);
    await expect(first.result.current.verifyOtp(email, '456789')).rejects.toThrow('Network request failed');
  });
  expect(JSON.stringify(mockWrite.mock.calls)).not.toMatch(/456789|Example123/);
  first.unmount();
  const { result } = await open();
  mockVerify.mockResolvedValueOnce({ error: { code: 'otp_expired' } });
  await act(async () => {
    await expect(result.current.verifyOtp(email, '456789', password)).rejects.toBeInstanceOf(SignupReplyLost);
  });
  expect(result.current.isSignedIn).toBe(false);
});

it('holds a matching session received while discarding a different registration', async () => {
  mockStored = JSON.stringify({ email });
  mockSession = { user: { id: 'other', email: 'other@uwo.ca' } };
  mockDelete.mockImplementationOnce(async () => {
    mockStored = null;
    mockSession = session;
    mockNotify('SIGNED_IN', session);
  });
  const view = await open();
  expect(view.result.current).toMatchObject({ isSignedIn: false, signup: { confirmed: true, needsPassword: true } });
  view.unmount();
  const restarted = await open();
  expect(restarted.result.current.isSignedIn).toBe(false);
});
