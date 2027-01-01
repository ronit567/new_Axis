// What a person reads when the request itself fails, produced by the real
// Supabase clients through the app's own fetch wrapper.
import { PostgrestClient } from '@supabase/postgrest-js';
import { createFetchWithTimeout, REQUEST_TIMEOUT_MS } from '../../lib/fetchWithTimeout';
import { errorMessage, operationCode } from '../../lib/errors';

const technical = /abort|fetch failed|exception|<html|<\/|TypeError|FetchError|\{\}/i;
const read = async (base: typeof fetch) => {
  const { error } = await new PostgrestClient('http://local.test', { fetch: createFetchWithTimeout(base) })
    .from('listings').insert({ title: 'x' });
  return error;
};

it('a request that times out', async () => {
  jest.useFakeTimers();
  const pending = read(((_url: unknown, init: RequestInit) => new Promise((_ok, fail) => {
    init.signal!.addEventListener('abort', () => fail(new Error('fetch failed: FetchRequestCanceledException: Fetch request has been canceled')));
  })) as typeof fetch);
  await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1);
  jest.useRealTimers();
  const error = await pending;
  expect(errorMessage(error)).not.toMatch(technical);
});

it('a connection that cannot be opened, in the words of the native fetch', async () => {
  const error = await read((async () => {
    throw new Error('fetch failed: UnexpectedException: Could not connect to the server.');
  }) as typeof fetch);
  expect(errorMessage(error)).not.toMatch(technical);
  expect(operationCode(error)).toBeNull();
});

it('a gateway answering with a web page', async () => {
  const error = await read((async () => new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', { status: 502 })) as typeof fetch);
  expect(errorMessage(error)).not.toMatch(technical);
});

it('the auth server answering 503', async () => {
  const { AuthClient } = require('@supabase/auth-js');
  const auth = new AuthClient({
    url: 'http://local.test', autoRefreshToken: false, persistSession: false,
    fetch: async () => new Response('upstream unavailable', { status: 503 }),
  });
  const { error } = await auth.signInWithPassword({ email: 'a@uwo.ca', password: 'Example123' });
  expect(errorMessage(error)).not.toMatch(technical);
});

it('database wording for a missing or duplicate row', () => {
  expect(errorMessage({ code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object' })).not.toMatch(/JSON/);
  expect(errorMessage({ code: '57014', message: 'canceling statement due to statement timeout' })).not.toMatch(/statement/);
});

it.each(['abort', 'request canceled', 'timed out', 'fetch failed'])('handles %s consistently', message => {
  expect(errorMessage({ message })).toBe('Check your connection and try again.');
  expect(operationCode({ message })).toBeNull();
});
