// Axis — report-alert.
//
// Called by the reports_notify_new trigger (migration 0043) on every INSERT
// into public.reports. Copies the reported photos to the private evidence bucket
// (evidence.ts), then reads the joined row out of reports_queue and sends two
// emails:
//
//   1. an alert to whoever owns the moderation queue, so a report doesn't wait
//      for someone to open Studio;
//   2. a confirmation to the reporter, so they know it arrived. Its Reply-To is
//      the published contact address, so "I have more to add" reaches a person
//      without showing the reporter who the moderators are.
//
// The photo copy and the two sends are independent: none of them failing costs
// the others. File work resumes on later calls.
//
// Postgres authenticates with a shared secret. Deploy with --no-verify-jwt.
//
// Secrets (supabase secrets set):
//   REPORT_ALERT_SECRET       same random string as the report_alert_secret vault entry
//   RESEND_API_KEY            https://resend.com — free tier covers this volume
//   REPORT_ALERT_TO           who gets the alert; several addresses can be
//                             separated by commas      (default axis.app@outlook.com)
//   REPORT_REPLY_TO           where a reporter's reply goes
//                             (default axis.app@outlook.com)
//   REPORT_ALERT_FROM         verified Resend sender   (default alerts@dataaxis.org)
//   REPORT_CONFIRMATION_FROM  verified Resend sender   (default reports@dataaxis.org)

import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  buildAlertEmail,
  buildConfirmationEmail,
  parseRecipients,
  type Email,
  type QueueRow,
} from './email.ts';
import { copyEvidence, maintainEvidence, type EvidenceClient } from './evidence.ts';

const ALERT_SECRET = Deno.env.get('REPORT_ALERT_SECRET');
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY');
const CONTACT = 'axis.app@outlook.com';
const ALERT_TO = parseRecipients(Deno.env.get('REPORT_ALERT_TO'), CONTACT);
const REPLY_TO = Deno.env.get('REPORT_REPLY_TO') || CONTACT;
const ALERT_FROM = Deno.env.get('REPORT_ALERT_FROM') ?? 'Axis alerts <alerts@dataaxis.org>';
const CONFIRMATION_FROM =
  Deno.env.get('REPORT_CONFIRMATION_FROM') ?? 'Axis <reports@dataaxis.org>';

// Constant-time-ish compare so a wrong secret can't be probed byte by byte.
function secretMatches(given: string | null, expected: string): boolean {
  if (!given || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// One Resend call. Resolves to whether it was accepted; failures are logged
// here so the caller only has to decide the response status.
async function send(
  label: string,
  reportId: string,
  message: Email & { from: string; to: string[]; replyTo?: string },
): Promise<boolean> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: message.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      }),
    });
    if (!res.ok) {
      console.error(`report-alert: ${label} send failed for ${reportId} (${res.status}):`, await res.text());
      return false;
    }
    return true;
  } catch (e) {
    console.error(`report-alert: ${label} send threw for ${reportId}:`, e instanceof Error ? e.message : e);
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('method not allowed', { status: 405 });
  }
  if (!ALERT_SECRET) {
    console.error('report-alert: REPORT_ALERT_SECRET is not set');
    return new Response('not configured', { status: 500 });
  }
  if (!secretMatches(req.headers.get('x-axis-alert-secret'), ALERT_SECRET)) {
    return new Response('forbidden', { status: 403 });
  }

  let reportId: string | undefined;
  let maintenance = false;
  try {
    const body = await req.json();
    reportId = body?.report_id;
    maintenance = body?.maintenance === true;
  } catch {
    return new Response('bad request', { status: 400 });
  }
  if (!reportId && !maintenance) return new Response('missing report_id', { status: 400 });

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const files = supabase as unknown as EvidenceClient;
  if (maintenance || !reportId) {
    // Counts only. A failure answers 502, so it stands out in net._http_response.
    const work = await maintainEvidence(files);
    const failed = Object.values(work).some((w) => w.failed > 0);
    return Response.json(work, { status: failed ? 502 : 200 });
  }
  if (!RESEND_API_KEY) {
    await copyEvidence(files, reportId);
    await maintainEvidence(files);
    return new Response('mail not configured', { status: 500 });
  }

  // Start copying before the mail request so neither waits on the other.
  const photos = copyEvidence(files, reportId);

  // 0043 grants service_role SELECT on this view specifically; it still holds
  // no SELECT on reports, listings or profiles.
  const { data, error } = await supabase
    .from('reports_queue')
    .select('*')
    .eq('id', reportId)
    .single();

  if (error || !data) {
    console.error(`report-alert: could not read report ${reportId}:`, error?.message);
    await photos;
    await maintainEvidence(files);
    return new Response('report not found', { status: 404 });
  }

  const row = data as QueueRow;

  // Logged, not retried: a dropped alert must not wedge the queue. The
  // twice-daily Studio check in MODERATION.md is the backstop.
  const alerted = await send('alert', reportId, {
    ...buildAlertEmail(row),
    from: ALERT_FROM,
    to: ALERT_TO,
  });

  // 0036 caps a reporter at 20 reports a day, and this only ever goes to the
  // reporter's own verified address, so it can't be turned into a way to mail
  // someone else.
  const confirmation = buildConfirmationEmail(row);
  const confirmed = confirmation
    ? await send('confirmation', reportId, {
        ...confirmation,
        from: CONFIRMATION_FROM,
        to: [row.reporter_email!],
        replyTo: REPLY_TO,
      })
    : true;
  if (!confirmation) {
    console.log(`report-alert: no reporter email on report ${reportId}; confirmation skipped`);
  }

  const copied = await photos;
  await maintainEvidence(files);

  if (!alerted || !confirmed) {
    const failed = [!alerted && 'alert', !confirmed && 'confirmation'].filter(Boolean).join(' and ');
    return new Response(`${failed} failed`, { status: 502 });
  }

  console.log(
    `report-alert: alerted on report ${reportId}${confirmation ? ' and confirmed to the reporter' : ''}; ${copied.done} photo(s) copied, ${copied.failed} to retry`,
  );
  return new Response('ok', { status: 200 });
});
