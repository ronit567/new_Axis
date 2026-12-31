import { fetchReleaseControls, RELEASE_CONTROLS_TIMEOUT_MS } from '../ReleaseControlsRepository';

const originalFetch = global.fetch;
const originalUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const originalKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = ' https://stage.invalid/ ';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = ' sb_publishable_test ';
});

afterEach(() => {
  global.fetch = originalFetch;
  if (originalUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  else process.env.EXPO_PUBLIC_SUPABASE_URL = originalUrl;
  if (originalKey === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = originalKey;
  jest.useRealTimers();
});

it('uses only the public key and treats a 401 as unavailable', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401 });
  await expect(fetchReleaseControls(new AbortController().signal)).resolves.toBeNull();
  expect(global.fetch).toHaveBeenCalledWith(
    'https://stage.invalid/rest/v1/rpc/get_release_controls',
    { headers: { apikey: 'sb_publishable_test' }, signal: expect.anything() },
  );
});

it('bounds startup even when the network does not settle after abort', async () => {
  jest.useFakeTimers();
  global.fetch = jest.fn(() => new Promise(() => {}));
  const result = fetchReleaseControls(new AbortController().signal);
  jest.advanceTimersByTime(RELEASE_CONTROLS_TIMEOUT_MS);
  await expect(result).resolves.toBeNull();
});
