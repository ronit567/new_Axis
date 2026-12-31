// QueryProvider's 401 handler must go through the same offline-safe signOut
// fallback as an explicit sign-out (see ../QueryProvider.tsx and
// ../../context/AuthContext.tsx), not a raw supabase.auth.signOut() call —
// a raw call has no local fallback, so a 401 while offline would silently
// fail to clear the device and leave the user half-authenticated.
//
// We invoke the query cache's onError directly (it's the handler under test)
// rather than driving a real failing query through react-query, and mock
// supabase to control whether the "network" call succeeds.

const mockClearDevice = jest.fn();
const mockSignOut = jest.fn();
const mockDetachPush = jest.fn();
jest.mock('../../lib/push/lifecycle', () => ({
  detachPushForSignOut: (...args: unknown[]) => mockDetachPush(...args),
}));

jest.mock('../../lib/supabase', () => ({
  clearDeviceSession: () => mockClearDevice(),
  supabase: {
    auth: {
      signOut: (...args: unknown[]) => mockSignOut(...args),
    },
  },
}));

import { queryClient, setViewer, signOut } from '../QueryProvider';

function triggerAuthError(error: unknown) {
  queryClient.getQueryCache().config.onError?.(error as never, {} as never);
}

async function flushMicrotasks() {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  mockClearDevice.mockReset().mockResolvedValue(undefined);
  mockSignOut.mockReset();
  mockDetachPush.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('401 handler', () => {
  beforeEach(() => {
    setViewer('viewer');
    jest.spyOn(queryClient, 'clear');
  });
  afterEach(() => setViewer(null));
  it('ignores non-401 errors', async () => {
    triggerAuthError(new Error('boom'));
    await flushMicrotasks();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(queryClient.clear).not.toHaveBeenCalled();
  });

  it('clears device storage after an offline 401', async () => {
    mockSignOut.mockResolvedValue({ error: new Error('offline') });
    triggerAuthError({ status: 401 });
    await flushMicrotasks();
    expect(mockClearDevice).toHaveBeenCalled();
  });
});

const mockCapture = jest.fn();
jest.mock('../../lib/sentry', () => ({ captureOperationFailure: (...args: unknown[]) => mockCapture(...args) }));

it('only sends the operation name and error code for failed reads and writes', () => {
  const failure = { message: 'private text', code: 'P0001' } as never;
  const query = { queryKey: ['search', 'private search'] } as never;
  const onError = queryClient.getQueryCache().config.onError!;
  onError(failure, query);
  queryClient.getMutationCache().config.onError!(
    failure, 'private text', undefined, { options: { mutationKey: ['sendMessage'] } } as never, {} as never,
  );
  for (const message of ['Network request failed', 'Not signed in', 'CancelledError']) {
    onError(new Error(message), query);
  }
  expect(mockCapture.mock.calls).toEqual([['search', 'P0001'], ['sendMessage', 'P0001']]);
});

it('leaves guest queries alone on unauthorized responses', async () => {
  mockSignOut.mockResolvedValue({ error: null });
  triggerAuthError({ status: 401 });
  await flushMicrotasks();
  expect(mockSignOut).not.toHaveBeenCalled();
});

it('shares an in-flight sign-out only within the client that started it', async () => {
  const finishes: Array<(answer: { error: null }) => void> = [];
  mockSignOut.mockImplementation(() => new Promise(resolve => finishes.push(resolve)));
  setViewer('first');
  const first = signOut();
  await flushMicrotasks();
  setViewer('second');
  queryClient.setQueryDefaults(['inbox'], { gcTime: Infinity });
  queryClient.setQueryData(['inbox'], ['second']);
  const second = signOut();
  await flushMicrotasks();
  finishes[0]({ error: null });
  await first;
  expect(queryClient.getQueryData(['inbox'])).toEqual(['second']);
  expect(second).not.toBe(first);
  expect(signOut()).toBe(second);
  expect(mockSignOut).toHaveBeenCalledTimes(2);
  finishes[1]({ error: null });
  await second;
  expect(queryClient.getQueryData(['inbox'])).toBeUndefined();
  setViewer(null);
});

it('ignores a late sign-out after a different account signs in', async () => {
  setViewer('replacement');
  await signOut('deleted');
  expect(mockSignOut).not.toHaveBeenCalled();
  setViewer(null);
});

it('detaches push before signing out with a bounded wait', async () => {
  mockSignOut.mockResolvedValue({ error: null });
  await signOut();
  expect(mockDetachPush).toHaveBeenCalledWith(2500);
  expect(mockDetachPush.mock.invocationCallOrder[0]).toBeLessThan(mockSignOut.mock.invocationCallOrder[0]);
});

it('does not drop a new account while an earlier push detach is pending', async () => {
  let finishDetach = () => {};
  mockDetachPush.mockImplementation(() => new Promise<void>(resolve => { finishDetach = resolve; }));
  setViewer('first');
  const signingOut = signOut();
  setViewer('second');
  finishDetach();
  await signingOut;
  expect(mockSignOut).not.toHaveBeenCalled();
  setViewer(null);
});
