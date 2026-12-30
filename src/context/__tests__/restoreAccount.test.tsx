import { act, renderHook, waitFor } from '@testing-library/react-native';
import { clearDeviceSession } from '../../lib/supabase';
import { deleteItemAsync } from 'expo-secure-store';
import { AuthProvider, useAuth } from '../../context/AuthContext';

jest.mock('@react-native-async-storage/async-storage', () =>
  ({ default: require('@react-native-async-storage/async-storage/jest/async-storage-mock') }));

let mockSaved: string | null = null;
let mockLocked = false;
let mockSession: object | null = null;
let mockNotify: (event: string, session: unknown) => void;
// A keychain entry that can no longer be read, on every attempt.
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => { if (mockLocked) throw new Error('Keychain unavailable'); return mockSaved; }, setItemAsync: jest.fn(), deleteItemAsync: jest.fn(),
}));
jest.mock('../../lib/supabase', () => ({
  clearDeviceSession: jest.fn(),
  supabase: { auth: {
    getSession: async () => { if (!mockLocked && mockSession) throw new Error('Could not decrypt the value'); return { data: { session: mockSession }, error: null }; },
    onAuthStateChange: (callback: typeof mockNotify) => {
      mockNotify = callback;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    },
    signOut: async () => ({ error: null }),
  } },
}));

async function launch() {
  const { result } = renderHook(useAuth, { wrapper: AuthProvider });
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result;
}

it('opens Welcome if no session exists and the registration key is unavailable', async () => {
  mockLocked = true;
  mockSession = null;
  const auth = await launch();
  expect(auth.current).toMatchObject({ restoreFailed: false, isSignedIn: false, signup: null });
});

it.each([true, false])('offers a local reset on restore failure (registration locked %p)', async locked => {
  jest.clearAllMocks();
  mockLocked = locked;
  mockSession = { user: { id: 'saved' } };
  const auth = await launch();
  expect(auth.current).toMatchObject({ restoreFailed: true, isSignedIn: false });
  await act(async () => { await auth.current.continueSignedOut(); });
  expect(clearDeviceSession).toHaveBeenCalledTimes(1);
  expect(deleteItemAsync).toHaveBeenCalledWith('axis.pending-signup');
  expect(auth.current).toMatchObject({ restoreFailed: false, isSignedIn: false, signup: null });
  act(() => mockNotify('SIGNED_IN', { user: { id: 'new' } }));
  expect(auth.current.user?.id).toBe('new');
});

it('continues signed out if keychain deletion must wait for the next launch', async () => {
  mockLocked = true;
  mockSession = { user: { id: 'saved' } };
  jest.clearAllMocks();
  mockSaved = JSON.stringify({ email: 'alex@uwo.ca' });
  (deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error('Keychain unavailable'));
  const view = renderHook(useAuth, { wrapper: AuthProvider });
  await waitFor(() => expect(view.result.current.restoreFailed).toBe(true));
  await act(async () => { await view.result.current.continueSignedOut(); });
  expect(view.result.current.restoreFailed).toBe(false);
  view.unmount();
  mockLocked = false;
  mockSession = null;
  const next = await launch();
  expect(next.current).toMatchObject({ restoreFailed: false, isSignedIn: false, signup: null });
  expect(deleteItemAsync).toHaveBeenCalledTimes(2);
});
