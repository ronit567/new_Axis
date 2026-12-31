// Axis — push-dispatch core.
//
// Everything the worker decides, with no I/O of its own: the database RPCs and
// fetch are passed in. No imports and no Deno globals, so the same file runs in
// the edge function (index.ts) and under Jest (src/__tests__/pushDispatch.test.ts).
//
// One run:
//   1. claim due send jobs (push_claim_send_batch_v2, SKIP LOCKED leases; the
//      claim itself re-checks owner, generation, preference, message and
//      blocks), POST them to Expo, finalize each with its ticket outcome;
//   2. claim tickets whose receipt is due, fetch receipts, finalize;
//   3. purge old terminal rows.
//
// Outcomes are recorded in two steps on purpose. A ticket (`ticketed`) means
// Expo accepted the message; a receipt (`handed_off`) means Expo handed it to
// APNs/FCM. Neither means the phone displayed it, and nothing here claims so.

export const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send'
export const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts'
export const SEND_BATCH_SIZE = 100 // Expo's per-request maximum
export const RECEIPT_BATCH_SIZE = 300 // Expo allows 1000
export const LEASE_SECONDS = 60
export const REQUEST_TIMEOUT_MS = 10_000
export const MAX_SEND_ROUNDS = 5
export const MESSAGES_CHANNEL_ID = 'messages' // keep in step with src/lib/push/native.ts
export const PAYLOAD_VERSION = 1 // keep in step with src/lib/push/payload.ts
// Matches push_outbox.expires_at: a message buzz over an hour late is noise.
export const MESSAGE_TTL_SECONDS = 3600

// Lock-screen copy. Deliberately generic: no sender, no listing, no text.
export const MESSAGE_TITLE = 'New message'
export const MESSAGE_BODY = 'Open Axis to read it.'

export type SendJob = {
  job_id: string
  lease_token: string
  expo_push_token: string
  message_id: string | null
  notification_id?: string | null
  recipient_id: string
  attempt: number
}

export type ReceiptJob = {
  job_id: string
  lease_token: string
  ticket_id: string
  expo_push_token: string | null
}

export type SendOutcome = 'ticketed' | 'retry' | 'failed' | 'device_not_registered'
export type ReceiptOutcome = 'handed_off' | 'pending' | 'retry_send' | 'failed' | 'device_not_registered'

export type SendResult = {
  job_id: string
  lease_token: string
  outcome: SendOutcome
  ticket_id?: string
  error?: string
  retry_after_seconds?: number
  expo_push_token?: string
}

export type ReceiptResult = {
  job_id: string
  lease_token: string
  outcome: ReceiptOutcome
  error?: string
  retry_after_seconds?: number
  expo_push_token?: string
}

export type ExpoMessage = {
  to: string
  title: string
  body: string
  sound: 'default'
  priority: 'high'
  channelId: string
  ttl: number
  data: { v: number; recipient_id: string } & (
    { type: 'message'; message_id: string | null } |
    { type: 'listing'; notification_id: string }
  )
}

export type HttpResponseLike = { status: number; json(): Promise<unknown> }
export type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: unknown },
) => Promise<HttpResponseLike>

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>

export type DispatchDeps = {
  rpc: Rpc
  fetch: FetchLike
  accessToken?: string
  timeoutMs?: number
  random?: () => number
}

export type DispatchStats = {
  claimed: number
  ticketed: number
  retried: number
  failed: number
  deviceNotRegistered: number
  receiptsChecked: number
  handedOff: number
  receiptsPending: number
}

// Constant-time comparison for the shared secret.
export function secretMatches(given: string | null | undefined, expected: string): boolean {
  if (!given || !expected || given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0
}

// Exponential backoff with ±20% jitter: ~15s, 30s, 60s, 120s, 240s; capped.
export function backoffSeconds(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(600, 15 * 2 ** Math.max(0, attempt - 1))
  const jitter = 0.8 + random() * 0.4
  return Math.max(5, Math.round(base * jitter))
}

export function buildMessage(job: SendJob): ExpoMessage {
  const payload = { v: PAYLOAD_VERSION, recipient_id: job.recipient_id }
  return {
    to: job.expo_push_token,
    title: job.notification_id ? 'Listing update' : MESSAGE_TITLE,
    body: job.notification_id ? 'Open Axis for details.' : MESSAGE_BODY,
    sound: 'default',
    priority: 'high',
    channelId: MESSAGES_CHANNEL_ID,
    ttl: MESSAGE_TTL_SECONDS,
    data: job.notification_id
      ? { ...payload, type: 'listing', notification_id: job.notification_id }
      : { ...payload, type: 'message', message_id: job.message_id },
  }
}

// ── HTTP ────────────────────────────────────────────────────────────────────

export type HttpOutcome =
  | { kind: 'ok'; body: unknown }
  | { kind: 'transient'; error: string }
  | { kind: 'permanent'; error: string }

export async function postJson(
  deps: Pick<DispatchDeps, 'fetch' | 'accessToken' | 'timeoutMs'>,
  url: string,
  payload: unknown,
): Promise<HttpOutcome> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  }
  if (deps.accessToken) headers.Authorization = `Bearer ${deps.accessToken}`

  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS
  const Controller = (globalThis as { AbortController?: new () => { signal: unknown; abort(): void } })
    .AbortController
  const controller = Controller ? new Controller() : null
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      controller?.abort()
      resolve('timeout')
    }, timeoutMs)
  })

  try {
    const response = await Promise.race([
      deps.fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller?.signal,
      }),
      timeout,
    ])
    if (response === 'timeout') return { kind: 'transient', error: 'timeout' }
    // Expo: retry network errors, 429 and 5xx; a 4xx will not fix itself.
    if (response.status === 429 || response.status >= 500) {
      return { kind: 'transient', error: `HTTP_${response.status}` }
    }
    if (response.status < 200 || response.status >= 300) {
      return { kind: 'permanent', error: `HTTP_${response.status}` }
    }
    try {
      return { kind: 'ok', body: await response.json() }
    } catch {
      return { kind: 'transient', error: 'bad_json' }
    }
  } catch {
    return { kind: 'transient', error: 'network' }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

// ── Tickets ─────────────────────────────────────────────────────────────────

// Ticket/receipt error codes that will not go away by retrying the same
// message. DeviceNotRegistered is handled separately: it also detaches the
// device.
const PERMANENT_EXPO_ERRORS = new Set(['MessageTooBig', 'InvalidCredentials', 'MismatchSenderId'])

type ExpoTicket = { status?: unknown; id?: unknown; details?: { error?: unknown } }

function errorCode(item: { details?: { error?: unknown } } | undefined): string | null {
  const code = item?.details?.error
  return typeof code === 'string' && code.length > 0 ? code.slice(0, 60) : null
}

export function classifyTickets(
  jobs: SendJob[],
  http: HttpOutcome,
  random: () => number = Math.random,
): SendResult[] {
  const base = (job: SendJob) => ({ job_id: job.job_id, lease_token: job.lease_token })
  const retry = (job: SendJob, error: string): SendResult => ({
    ...base(job),
    outcome: 'retry',
    error,
    retry_after_seconds: backoffSeconds(job.attempt, random),
  })

  if (http.kind === 'transient') return jobs.map((job) => retry(job, http.error))
  if (http.kind === 'permanent') {
    return jobs.map((job) => ({ ...base(job), outcome: 'failed', error: http.error }))
  }

  const data = (http.body as { data?: unknown } | null)?.data
  // Tickets come back in request order, one per message. Anything else means
  // we cannot tell which ticket is whose: retry the batch (bounded by the
  // job's attempts) rather than guess.
  if (!Array.isArray(data) || data.length !== jobs.length) {
    return jobs.map((job) => retry(job, 'bad_ticket_response'))
  }

  return jobs.map((job, i): SendResult => {
    const ticket = data[i] as ExpoTicket | undefined
    if (ticket?.status === 'ok' && typeof ticket.id === 'string' && ticket.id) {
      return { ...base(job), outcome: 'ticketed', ticket_id: ticket.id }
    }
    const code = errorCode(ticket)
    if (code === 'DeviceNotRegistered') {
      return {
        ...base(job),
        outcome: 'device_not_registered',
        error: code,
        expo_push_token: job.expo_push_token,
      }
    }
    if (code && PERMANENT_EXPO_ERRORS.has(code)) {
      return { ...base(job), outcome: 'failed', error: code }
    }
    // MessageRateExceeded, or an error Expo did not name.
    return retry(job, code ?? 'ticket_error')
  })
}

// ── Receipts ────────────────────────────────────────────────────────────────

// How long to wait before asking again for a receipt that is not there yet.
export const RECEIPT_RETRY_SECONDS = 600

export function classifyReceipts(jobs: ReceiptJob[], http: HttpOutcome): ReceiptResult[] {
  const base = (job: ReceiptJob) => ({ job_id: job.job_id, lease_token: job.lease_token })

  // Whatever went wrong with the request, the receipts are still on Expo's
  // side for 24 hours; ask again later.
  if (http.kind !== 'ok') {
    return jobs.map((job) => ({
      ...base(job),
      outcome: 'pending',
      error: http.error,
      retry_after_seconds: RECEIPT_RETRY_SECONDS,
    }))
  }

  const data = (http.body as { data?: unknown } | null)?.data
  const receipts =
    typeof data === 'object' && data !== null && !Array.isArray(data)
      ? (data as Record<string, ExpoTicket | undefined>)
      : {}

  return jobs.map((job): ReceiptResult => {
    const receipt = receipts[job.ticket_id]
    if (!receipt) {
      return { ...base(job), outcome: 'pending', retry_after_seconds: RECEIPT_RETRY_SECONDS }
    }
    if (receipt.status === 'ok') return { ...base(job), outcome: 'handed_off' }
    const code = errorCode(receipt)
    if (code === 'DeviceNotRegistered') {
      return {
        ...base(job),
        outcome: 'device_not_registered',
        error: code,
        ...(job.expo_push_token ? { expo_push_token: job.expo_push_token } : {}),
      }
    }
    // This ticket is terminal: queue a new send with database-managed backoff.
    if (code === 'MessageRateExceeded') {
      return { ...base(job), outcome: 'retry_send', error: code }
    }
    // Other receipt errors are permanent.
    return { ...base(job), outcome: 'failed', error: code ?? 'receipt_error' }
  })
}

// ── One run ─────────────────────────────────────────────────────────────────

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export async function runDispatch(deps: DispatchDeps): Promise<DispatchStats> {
  const random = deps.random ?? Math.random
  const stats: DispatchStats = {
    claimed: 0,
    ticketed: 0,
    retried: 0,
    failed: 0,
    deviceNotRegistered: 0,
    receiptsChecked: 0,
    handedOff: 0,
    receiptsPending: 0,
  }

  for (let round = 0; round < MAX_SEND_ROUNDS; round++) {
    const jobs = asArray<SendJob>(
      await deps.rpc('push_claim_send_batch_v2', {
        p_limit: SEND_BATCH_SIZE,
        p_lease_seconds: LEASE_SECONDS,
      }),
    )
    if (jobs.length === 0) break
    stats.claimed += jobs.length

    const http = await postJson(deps, EXPO_SEND_URL, jobs.map(buildMessage))
    const results = classifyTickets(jobs, http, random)
    for (const r of results) {
      if (r.outcome === 'ticketed') stats.ticketed++
      else if (r.outcome === 'retry') stats.retried++
      else if (r.outcome === 'device_not_registered') stats.deviceNotRegistered++
      else stats.failed++
    }
    await deps.rpc('push_finalize_send', { p_results: results })
    if (jobs.length < SEND_BATCH_SIZE) break
  }

  const receiptJobs = asArray<ReceiptJob>(
    await deps.rpc('push_claim_receipt_batch', {
      p_limit: RECEIPT_BATCH_SIZE,
      p_lease_seconds: LEASE_SECONDS,
    }),
  )
  if (receiptJobs.length > 0) {
    stats.receiptsChecked = receiptJobs.length
    const http = await postJson(deps, EXPO_RECEIPTS_URL, {
      ids: receiptJobs.map((job) => job.ticket_id),
    })
    const results = classifyReceipts(receiptJobs, http)
    for (const r of results) {
      if (r.outcome === 'handed_off') stats.handedOff++
      else if (r.outcome === 'pending') stats.receiptsPending++
      else if (r.outcome === 'retry_send') stats.retried++
      else if (r.outcome === 'device_not_registered') stats.deviceNotRegistered++
      else stats.failed++
    }
    await deps.rpc('push_finalize_receipts', { p_results: results })
  }

  try {
    await deps.rpc('push_purge_stale', {})
  } catch {
    // housekeeping only
  }

  return stats
}
