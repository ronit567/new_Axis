// Only the committed database queue determines what to delete. The request
// carries no paths, and the service key stays inside the Edge Function.
import { createClient } from 'npm:@supabase/supabase-js@2';

Deno.serve(async request => {
  const secret = Deno.env.get('PHOTO_CLEANUP_SECRET');
  if (request.method !== 'POST' || !secret || request.headers.get('x-axis-cleanup-secret') !== secret) {
    return new Response(null, { status: 403 });
  }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data, error } = await db.from('pending_account_photos').select('bucket_id,name').limit(500);
  if (error) return new Response('Cannot read cleanup queue', { status: 500 });

  for (const bucket of ['avatars', 'listing-images']) {
    const paths = data.filter(row => row.bucket_id === bucket).map(row => row.name);
    if (!paths.length) continue;
    const result = await db.storage.from(bucket).remove(paths);
    if (result.error) return new Response('Storage cleanup failed', { status: 502 });
  }
  return new Response(null, { status: 204 });
});
