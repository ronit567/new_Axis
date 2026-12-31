// Axis — push-dispatch.
//
// Drains public.push_outbox (migration 0056) into Expo's push service and
// records tickets and receipts. All decisions live in dispatch.ts; this file is
// only HTTP, auth and wiring.
//
// Invoked two ways, both with the shared secret, both with an empty body:
//   * trg_enqueue_message_push -> push_kick_worker() posts right after a
//     message commits (pg_net), so a push normally leaves within seconds;
//   * a pg_cron job calling push_dispatch_tick() every minute, which drives
//     retries and receipt checks (see docs/PUSH_NOTIFICATIONS.md).
// Overlapping runs are safe: claims use SKIP LOCKED leases.
//
// There is no "send this" input. The request body is ignored; the worker only
// ever sends what the outbox holds, to the device the outbox row was queued
// for, after the claim re-checked it. Knowing the secret therefore lets a
// caller make the worker run early, nothing more.
//
// Auth is a shared secret, not a JWT, for the same reason as report-alert: the
// caller is Postgres, and the anon key ships in every copy of the app. Deploy
// with --no-verify-jwt.
//
// Secrets (supabase secrets set):
//   PUSH_DISPATCH_SECRET  same random string as the push_dispatch_secret vault entry
//   EXPO_ACCESS_TOKEN     optional; required only if "enhanced push security"
//                         is enabled for the project on expo.dev
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
//
// Logs carry counts and error codes only — never tokens or message ids.

import { createClient } from 'jsr:@supabase/supabase-js@2.118.0';
import { runDispatch, secretMatches, type FetchLike } from './dispatch.ts';

const DISPATCH_SECRET = Deno.env.get('PUSH_DISPATCH_SECRET');
const EXPO_ACCESS_TOKEN = Deno.env.get('EXPO_ACCESS_TOKEN') || undefined;

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('method not allowed', { status: 405 });
  }
  if (!DISPATCH_SECRET) {
    console.error('push-dispatch: PUSH_DISPATCH_SECRET is not set');
    return new Response('not configured', { status: 500 });
  }
  if (!secretMatches(req.headers.get('x-axis-push-secret'), DISPATCH_SECRET)) {
    return new Response('forbidden', { status: 403 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw new Error(`${fn} failed: ${error.code ?? ''} ${error.message}`);
    return data;
  };

  try {
    const stats = await runDispatch({
      rpc,
      fetch: fetch as unknown as FetchLike,
      accessToken: EXPO_ACCESS_TOKEN,
    });
    console.log('push-dispatch:', JSON.stringify(stats));
    return Response.json(stats);
  } catch (e) {
    // Leases lapse on their own, so a failed run is retried by the next one.
    console.error('push-dispatch: run failed:', e instanceof Error ? e.message : String(e));
    return new Response('dispatch failed', { status: 500 });
  }
});
