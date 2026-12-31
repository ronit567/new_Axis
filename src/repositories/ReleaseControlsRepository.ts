import { releaseControlsFrom } from '../lib/releaseControls';

export const RELEASE_CONTROLS_TIMEOUT_MS = 2_000;

async function readPublicControls(signal: AbortSignal) {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return null;

  const response = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/get_release_controls`, {
    headers: { apikey: key, ...(!key.startsWith('sb_publishable_') && { Authorization: `Bearer ${key}` }) },
    signal,
  });
  if (!response.ok) return null;
  const rows: unknown = await response.json();
  return Array.isArray(rows) && rows.length === 1 ? releaseControlsFrom(rows[0]) : null;
}

export async function fetchReleaseControls(signal: AbortSignal) {
  const request = new AbortController();
  let resolveUnavailable: (() => void) | undefined;
  const unavailable = new Promise<null>(resolve => {
    resolveUnavailable = () => resolve(null);
  });
  function cancel() {
    request.abort();
    resolveUnavailable?.();
  }

  if (signal.aborted) return null;
  signal.addEventListener('abort', cancel);
  const timer = setTimeout(cancel, RELEASE_CONTROLS_TIMEOUT_MS);

  try {
    return await Promise.race([readPublicControls(request.signal), unavailable]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}
