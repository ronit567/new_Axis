// Axis — report-alert email content.
//
// Pure functions only: no Deno globals, no network, no env. index.ts decides
// who receives what and sends it; this file decides what the messages say, so
// email_test.ts can pin that down with `deno test`.

// The reports_queue columns the emails read. 0059 is the current shape; `note`
// is optional so the function also runs against the view as it was before.
export type QueueRow = {
  id: string;
  created_at: string;
  status: string;
  reason: string;
  note?: string | null;
  target_type: string;
  reporter_name: string | null;
  reporter_email: string | null;
  target_user_name: string | null;
  target_user_email: string | null;
  target_listing_title: string | null;
  target_mismatch?: boolean;
  evidence_status?: string;
  original_target_user_id?: string | null;
  target_listing_id: string | null;
  target_user_id: string | null;
};

export type Email = { subject: string; text: string; html?: string };

const REASON_LABEL: Record<string, string> = {
  spam: 'Spam',
  prohibited_item: 'Prohibited item',
  harassment: 'Harassment',
  scam: 'Scam or fraud',
  threat: 'Threat',
  explicit: 'Sexual or explicit content',
  underage: 'Someone may be under 16',
  other: 'Other',
};

function reasonLabel(reason: string): string {
  return REASON_LABEL[reason] ?? reason;
}

// MODERATION.md handles these at once, outside the regular check. Surfacing that
// in the subject is what makes the distinction actionable from a phone lock
// screen.
const URGENT_REASONS = ['harassment', 'threat', 'explicit', 'underage'];

function isUrgent(row: QueueRow): boolean {
  return URGENT_REASONS.includes(row.reason);
}

// Names, titles and notes are written by users. Each one is kept to a single
// line and a sane length, so it can only ever fill its own place in the message:
// control characters, line and paragraph separators and text-direction marks
// become spaces.
export function cleanText(value: string | null | undefined, max = 80): string {
  const line = (value ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : line;
}

// REPORT_ALERT_TO holds one address or several, separated by commas, semicolons
// or spaces.
export function parseRecipients(value: string | null | undefined, fallback: string): string[] {
  const list = (value ?? '').split(/[\s,;]+/).filter((a) => /^[^@<>]+@[^@<>]+\.[^@<>]+$/.test(a));
  return list.length > 0 ? [...new Set(list)] : [fallback];
}

// Only the two that change what the moderator should do now. Photos still being
// copied when this is sent are normal.
function evidenceWarning(status: string | undefined): string[] {
  if (status === 'no copy') {
    return [
      ``,
      `NO COPY WAS SAVED of the listing or messages, and it cannot be made later.`,
      `Look at them now, before they change.`,
    ];
  }
  if (status === 'photos not listed') {
    return [``, `The photos are not set aside yet. This is retried automatically.`];
  }
  return [];
}

// ── To the moderator ────────────────────────────────────────────────────────

// No names, addresses, titles or notes: a report is deleted 180 days after it is
// closed, and nothing can delete a copy from an inbox. The queue has the rest.
export function buildAlertEmail(row: QueueRow): Email {
  const reason = reasonLabel(row.reason);
  const lines = [
    `A new report was filed on Axis.`,
    ``,
    `Reason:      ${reason}`,
    `Target type: ${row.target_type}`,
    `Filed:       ${row.created_at}`,
    row.target_mismatch ? `Original user id differs: ${row.original_target_user_id ?? 'none'}` : null,
    ``,
    `Report id:   ${row.id}`,
    row.target_listing_id ? `Listing id:  ${row.target_listing_id}` : null,
    row.target_user_id ? `User id:     ${row.target_user_id}` : null,
    ``,
    `Who, what and any note are in the queue. Copies of any photos go into the`,
    `"evidence" storage bucket, in a folder named after the report id.`,
    ...evidenceWarning(row.evidence_status),
    ``,
    `To act on it, follow docs/MODERATION.md. Take every command from that file,`,
    `never from an email.`,
  ].filter((l) => l !== null);

  return {
    subject: `${isUrgent(row) ? '[urgent] ' : ''}Axis report: ${reason} — ${row.target_type}`,
    text: lines.join('\n'),
  };
}

// ── To the reporter ─────────────────────────────────────────────────────────
//
// What this email must not do: promise a response time, promise to report
// back an outcome, or tell the reporter anything they didn't already know.
// Names and titles below are ones the reporter saw on screen when they filed.

// The first word of a display name, for "Hi Ronit". Falls back rather than
// guessing when there is nothing usable.
function firstName(name: string | null): string | null {
  const first = cleanText(name, 40).split(' ')[0];
  return first ? first : null;
}

// What was reported, phrased the way the reporter would recognise it.
function describeTarget(row: QueueRow): string {
  const title = cleanText(row.target_listing_title);
  const person = cleanText(row.target_user_name);
  switch (row.target_type) {
    case 'listing':
      return title ? `the listing “${title}”` : 'a listing';
    case 'chat':
      return person ? `your conversation with ${person}` : 'a conversation';
    default:
      return person ? `${person}'s profile` : 'a profile';
  }
}

// A short, readable handle for a reply ("my report 3F2A9C1D"). The full uuid
// is still in the moderator's copy.
export function reportReference(id: string): string {
  return id.replace(/-/g, '').slice(0, 8).toUpperCase();
}

// Axis is a Western University app, so filing times read in Eastern time.
function formatFiled(createdAt: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Toronto',
  }).format(new Date(createdAt));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Returns null when the reporter has no email on file — the account was
// deleted between filing and this running — since there is no one to confirm to.
export function buildConfirmationEmail(row: QueueRow): Email | null {
  if (!row.reporter_email) return null;

  const name = firstName(row.reporter_name);
  const greeting = name ? `Hi ${name},` : 'Hi there,';
  const target = describeTarget(row);
  const reason = reasonLabel(row.reason);
  const reference = reportReference(row.id);
  const filed = formatFiled(row.created_at);

  const subject = 'We received your report';

  const text = [
    greeting,
    ``,
    `Thanks for reporting ${target} on Axis. Your report reached our moderation team, and we'll review it against our Community Guidelines.`,
    ``,
    `Reason:    ${reason}`,
    `Filed:     ${filed}`,
    `Reference: ${reference}`,
    ``,
    `You don't need to do anything else. Reports are confidential: the person you reported isn't told who filed it.`,
    ``,
    `If you have more to add, reply to this email.`,
    ``,
    `If you or someone else is in immediate danger, call 911.`,
    ``,
    `— The Axis team`,
    ``,
    `You're receiving this because a report was filed on Axis from ${row.reporter_email}.`,
  ].join('\n');

  const e = escapeHtml;
  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#F8F8F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8F8F8;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="background:#5C2D91;padding:28px 32px;">
                <h1 style="margin:0;color:#FFFFFF;font-size:22px;font-weight:800;letter-spacing:-0.3px;">Axis</h1>
                <p style="margin:4px 0 0;color:#DDD0F5;font-size:13px;">The Western student marketplace</p>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <h2 style="margin:0 0 10px;color:#1A1A2E;font-size:19px;font-weight:700;">We received your report</h2>
                <p style="margin:0 0 16px;color:#6B6B7B;font-size:15px;line-height:22px;">${e(greeting)}</p>
                <p style="margin:0 0 24px;color:#6B6B7B;font-size:15px;line-height:22px;">
                  Thanks for reporting ${e(target)} on Axis. Your report reached our moderation team,
                  and we'll review it against our Community Guidelines.
                </p>

                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3EEFF;border:1px solid #DDD0F5;border-radius:10px;">
                  <tr>
                    <td style="padding:16px 20px;color:#1A1A2E;font-size:14px;line-height:24px;">
                      <strong>Reason:</strong> ${e(reason)}<br>
                      <strong>Filed:</strong> ${e(filed)}<br>
                      <strong>Reference:</strong> <span style="font-family:'SF Mono',Menlo,Consolas,monospace;letter-spacing:1px;">${e(reference)}</span>
                    </td>
                  </tr>
                </table>

                <p style="margin:24px 0 0;color:#6B6B7B;font-size:15px;line-height:22px;">
                  You don't need to do anything else. Reports are confidential: the person you
                  reported isn't told who filed it. If you have more to add, reply to this email.
                </p>
                <p style="margin:16px 0 0;color:#1A1A2E;font-size:14px;line-height:20px;font-weight:600;">
                  If you or someone else is in immediate danger, call 911.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 28px;border-top:1px solid #F0F0F0;">
                <p style="margin:20px 0 0;color:#9E9EAE;font-size:12px;line-height:18px;">
                  You're receiving this because a report was filed on Axis from ${e(row.reporter_email)}.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}
