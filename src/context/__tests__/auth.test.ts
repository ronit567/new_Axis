// Auth action tests: sign-up result routing and offline-safe sign-out.
//
// signUp closes over the `supabase` singleton. signOut is defined in
// QueryProvider (re-exported from AuthContext) since it also needs the real
// queryClient — we mock supabase and spy on queryClient.clear to assert the
// observable effects (what supabase call was made, whether the cache was
// cleared) without touching a live network or device keychain.

const mockClearDevice = jest.fn();
const mockSignOut = jest.fn();
const mockSignUp = jest.fn();

jest.mock('../../lib/supabase', () => ({
  clearDeviceSession: () => mockClearDevice(),
  supabase: {
    auth: {
      signOut: (...args: unknown[]) => mockSignOut(...args),
      signUp: (...args: unknown[]) => mockSignUp(...args),
    },
  },
}));

import { signUp, signOut } from '../AuthContext';
import { queryClient } from '../../providers/QueryProvider';

beforeEach(() => {
  mockClearDevice.mockReset().mockResolvedValue(undefined);
  mockSignOut.mockReset();
  mockSignUp.mockReset();
  jest.spyOn(queryClient, 'clear').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('signUp result routing', () => {
  it('returns "signed-in" when the project auto-confirms and a session comes back', async () => {
    mockSignUp.mockResolvedValue({ data: { session: { access_token: 'x' }, user: {} }, error: null });
    await expect(signUp('a@uwo.ca', 'pw')).resolves.toBe('signed-in');
  });

  it('returns "exists" for an already-registered email (empty identities, no session)', async () => {
    mockSignUp.mockResolvedValue({ data: { session: null, user: { identities: [] } }, error: null });
    await expect(signUp('a@uwo.ca', 'pw')).resolves.toBe('exists');
  });

  it('returns "verify" for a fresh sign-up awaiting email confirmation', async () => {
    mockSignUp.mockResolvedValue({ data: { session: null, user: { identities: [{ id: '1' }] } }, error: null });
    await expect(signUp('a@uwo.ca', 'pw')).resolves.toBe('verify');
  });

  it('throws when supabase returns an error', async () => {
    mockSignUp.mockResolvedValue({ data: {}, error: new Error('boom') });
    await expect(signUp('a@uwo.ca', 'pw')).rejects.toThrow('boom');
  });
});

describe('signOut clears the device and cache', () => {
  it('clears the query cache after a successful global sign-out (no local fallback)', async () => {
    mockSignOut.mockResolvedValueOnce({ error: null });
    await signOut();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockSignOut).toHaveBeenCalledWith(); // global scope = no args
    expect(queryClient.clear).toHaveBeenCalledTimes(1);
  });

  it('clears the cache even if the device storage fails', async () => {
    mockSignOut.mockRejectedValue(new Error('offline'));
    mockClearDevice.mockRejectedValue(new Error('keychain locked'));
    await expect(signOut()).rejects.toThrow('keychain locked');
    expect(queryClient.clear).toHaveBeenCalled();
  });
});

it('clears stored credentials when revocation fails offline', async () => {
  mockSignOut.mockResolvedValue({ error: new Error('offline') });
  await expect(signOut()).resolves.toBeUndefined();
  expect(mockClearDevice).toHaveBeenCalledTimes(1);
  expect(queryClient.clear).toHaveBeenCalled();
});
