// The push-dispatch worker's decisions (supabase/functions/push-dispatch/
// dispatch.ts). The module has no imports and no Deno globals, so it runs here
// unchanged; the edge function's index.ts only wires it to HTTP.

import {
  EXPO_RECEIPTS_URL,
  EXPO_SEND_URL,
  MESSAGE_BODY,
  MESSAGE_TITLE,
  backoffSeconds,
  buildMessage,
  classifyReceipts,
  classifyTickets,
  postJson,
  runDispatch,
  secretMatches,
  type FetchLike,
  type ReceiptJob,
  type SendJob,
} from '../../supabase/functions/push-dispatch/dispatch';

const job = (n: number, attempt = 1): SendJob => ({
  job_id: `job-${n}`,
  lease_token: `lease-${n}`,
  expo_push_token: `ExponentPushToken[device-${n}]`,
  message_id: `msg-${n}`,
  recipient_id: `user-${n}`,
  attempt,
});

const receiptJob = (n: number): ReceiptJob => ({
  job_id: `job-${n}`,
  lease_token: `rlease-${n}`,
  ticket_id: `ticket-${n}`,
  expo_push_token: `ExponentPushToken[device-${n}]`,
});

const ok = (body: unknown) => ({ kind: 'ok' as const, body });
const half = () => 0.5; // jitter factor exactly 1.0

it('keeps saved listing content out of an Expo notification', () => {
  const message = buildMessage({ ...job(1), message_id: null, notification_id: 'listing-notification' });
  expect(message.title).toBe('Listing update');
  expect(message.data).toEqual({
    v: 1, type: 'listing', notification_id: 'listing-notification', recipient_id: 'user-1',
  });
});

describe('secretMatches', () => {
  it('accepts only the exact secret', () => {
    expect(secretMatches('s3cret-value', 's3cret-value')).toBe(true);
    expect(secretMatches('s3cret-valuf', 's3cret-value')).toBe(false);
    expect(secretMatches('short', 's3cret-value')).toBe(false);
    expect(secretMatches(null, 's3cret-value')).toBe(false);
    expect(secretMatches('', '')).toBe(false);
  });
});

describe('buildMessage', () => {
  it('carries generic copy only, and the routing payload the app validates', () => {
    const message = buildMessage(job(1));
    expect(message.title).toBe(MESSAGE_TITLE);
    expect(message.body).toBe(MESSAGE_BODY);
    expect(`${message.title} ${message.body}`).not.toMatch(/msg-1|user-1/);
    expect(message.data).toEqual({ v: 1, type: 'message', message_id: 'msg-1', recipient_id: 'user-1' });
    expect(message.channelId).toBe('messages');
    expect(message.to).toBe('ExponentPushToken[device-1]');
  });
});

describe('backoffSeconds', () => {
  it('grows exponentially, is jittered, and is capped', () => {
    expect(backoffSeconds(1, half)).toBe(15);
    expect(backoffSeconds(2, half)).toBe(30);
    expect(backoffSeconds(3, half)).toBe(60);
    expect(backoffSeconds(30, half)).toBe(600);
    expect(backoffSeconds(1, () => 0)).toBe(12);
    expect(backoffSeconds(1, () => 1)).toBe(18);
  });
});

describe('classifyTickets', () => {
  it('maps tickets to jobs in order', () => {
    const results = classifyTickets(
      [job(1), job(2), job(3), job(4)],
      ok({
        data: [
          { status: 'ok', id: 'ticket-1' },
          { status: 'error', message: 'x', details: { error: 'DeviceNotRegistered' } },
          { status: 'error', message: 'x', details: { error: 'MessageRateExceeded' } },
          { status: 'error', message: 'x', details: { error: 'MessageTooBig' } },
        ],
      }),
      half,
    );
    expect(results).toEqual([
      { job_id: 'job-1', lease_token: 'lease-1', outcome: 'ticketed', ticket_id: 'ticket-1' },
      {
        job_id: 'job-2',
        lease_token: 'lease-2',
        outcome: 'device_not_registered',
        error: 'DeviceNotRegistered',
        // the exact token sent, so only that token + generation is disabled
        expo_push_token: 'ExponentPushToken[device-2]',
      },
      {
        job_id: 'job-3',
        lease_token: 'lease-3',
        outcome: 'retry',
        error: 'MessageRateExceeded',
        retry_after_seconds: 15,
      },
      { job_id: 'job-4', lease_token: 'lease-4', outcome: 'failed', error: 'MessageTooBig' },
    ]);
  });

  it('treats credential errors as permanent', () => {
    const [r] = classifyTickets(
      [job(1)],
      ok({ data: [{ status: 'error', details: { error: 'InvalidCredentials' } }] }),
    );
    expect(r.outcome).toBe('failed');
  });

  it('retries every job on a transient HTTP failure, backing off by attempt', () => {
    const results = classifyTickets(
      [job(1, 1), job(2, 3)],
      { kind: 'transient', error: 'HTTP_503' },
      half,
    );
    expect(results.map((r) => [r.outcome, r.retry_after_seconds])).toEqual([
      ['retry', 15],
      ['retry', 60],
    ]);
  });

  it('fails every job on a permanent HTTP failure', () => {
    const results = classifyTickets([job(1)], { kind: 'permanent', error: 'HTTP_400' });
    expect(results[0]).toMatchObject({ outcome: 'failed', error: 'HTTP_400' });
  });

  it('retries rather than guessing when the ticket list does not line up', () => {
    const results = classifyTickets([job(1), job(2)], ok({ data: [{ status: 'ok', id: 't' }] }));
    expect(results.every((r) => r.outcome === 'retry')).toBe(true);
  });
});

describe('classifyReceipts', () => {
  it('separates handoff, not-yet-available, and failures', () => {
    const results = classifyReceipts(
      [receiptJob(1), receiptJob(2), receiptJob(3), receiptJob(4)],
      ok({
        data: {
          'ticket-1': { status: 'ok' },
          'ticket-3': { status: 'error', details: { error: 'DeviceNotRegistered' } },
          'ticket-4': { status: 'error', details: { error: 'MessageRateExceeded' } },
        },
      }),
    );
    expect(results.map((r) => r.outcome)).toEqual([
      'handed_off',
      'pending', // no receipt yet: ask again later
      'device_not_registered',
      'retry_send',
    ]);
    expect(results[3]).toEqual({ job_id: 'job-4', lease_token: 'rlease-4', outcome: 'retry_send', error: 'MessageRateExceeded' });
    expect(results[2].expo_push_token).toBe('ExponentPushToken[device-3]');
  });

  it('still treats other receipt errors as permanent', () => {
    const [result] = classifyReceipts([receiptJob(1)], ok({ data: {
      'ticket-1': { status: 'error', details: { error: 'MessageTooBig' } },
    } }));
    expect(result).toMatchObject({ outcome: 'failed', error: 'MessageTooBig' });
  });

  it('keeps every ticket pending when the receipt request fails', () => {
    const results = classifyReceipts([receiptJob(1)], { kind: 'transient', error: 'timeout' });
    expect(results[0]).toMatchObject({ outcome: 'pending', error: 'timeout' });
  });
});

describe('postJson', () => {
  const respond = (status: number, body: unknown = {}): FetchLike =>
    jest.fn(async () => ({ status, json: async () => body }));

  it('classifies 2xx, 429/5xx and other 4xx', async () => {
    expect((await postJson({ fetch: respond(200, { data: [] }) }, EXPO_SEND_URL, [])).kind).toBe('ok');
    expect(await postJson({ fetch: respond(429) }, EXPO_SEND_URL, [])).toEqual({
      kind: 'transient',
      error: 'HTTP_429',
    });
    expect((await postJson({ fetch: respond(502) }, EXPO_SEND_URL, [])).kind).toBe('transient');
    expect(await postJson({ fetch: respond(400) }, EXPO_SEND_URL, [])).toEqual({
      kind: 'permanent',
      error: 'HTTP_400',
    });
  });

  it('treats a network error as transient', async () => {
    const fetch: FetchLike = async () => {
      throw new Error('ECONNRESET');
    };
    expect(await postJson({ fetch }, EXPO_SEND_URL, [])).toEqual({ kind: 'transient', error: 'network' });
  });

  it('gives up on a hung request after the timeout', async () => {
    const fetch: FetchLike = () => new Promise(() => {});
    expect(await postJson({ fetch, timeoutMs: 20 }, EXPO_SEND_URL, [])).toEqual({
      kind: 'transient',
      error: 'timeout',
    });
  });

  it('sends the access token only when configured', async () => {
    const fetch = respond(200);
    await postJson({ fetch, accessToken: 'tok' }, EXPO_SEND_URL, []);
    expect((fetch as jest.Mock).mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
    const plain = respond(200);
    await postJson({ fetch: plain }, EXPO_SEND_URL, []);
    expect((plain as jest.Mock).mock.calls[0][1].headers.Authorization).toBeUndefined();
  });
});

describe('runDispatch', () => {
  function fakeRpc(claims: SendJob[][], receipts: ReceiptJob[] = []) {
    const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const queue = [...claims];
    const rpc = jest.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === 'push_claim_send_batch_v2') return queue.shift() ?? [];
      if (fn === 'push_claim_receipt_batch') return receipts;
      return 0;
    });
    return { rpc, calls };
  }

  it('sends claimed jobs, finalizes tickets, then checks due receipts', async () => {
    const { rpc, calls } = fakeRpc([[job(1), job(2)]], [receiptJob(9)]);
    const fetch: FetchLike = jest.fn(async (url) => ({
      status: 200,
      json: async () =>
        url === EXPO_SEND_URL
          ? {
              data: [
                { status: 'ok', id: 'ticket-1' },
                { status: 'error', details: { error: 'DeviceNotRegistered' } },
              ],
            }
          : { data: { 'ticket-9': { status: 'ok' } } },
    }));

    const stats = await runDispatch({ rpc, fetch, random: half });

    expect(stats).toMatchObject({
      claimed: 2,
      ticketed: 1,
      deviceNotRegistered: 1,
      receiptsChecked: 1,
      handedOff: 1,
    });
    expect(calls.map((c) => c.fn)).toEqual([
      'push_claim_send_batch_v2',
      'push_finalize_send',
      'push_claim_receipt_batch',
      'push_finalize_receipts',
      'push_purge_stale',
    ]);
    const sent = JSON.parse((fetch as jest.Mock).mock.calls[0][1].body);
    expect(sent).toHaveLength(2);
    expect((fetch as jest.Mock).mock.calls[1][0]).toBe(EXPO_RECEIPTS_URL);
    expect(JSON.parse((fetch as jest.Mock).mock.calls[1][1].body)).toEqual({ ids: ['ticket-9'] });
  });

  it('an Expo outage re-queues everything with backoff instead of dropping it', async () => {
    const { rpc, calls } = fakeRpc([[job(1, 2)]]);
    const fetch: FetchLike = async () => ({ status: 503, json: async () => ({}) });
    const stats = await runDispatch({ rpc, fetch, random: half });
    expect(stats.retried).toBe(1);
    const finalize = calls.find((c) => c.fn === 'push_finalize_send');
    expect(finalize?.args.p_results).toEqual([
      { job_id: 'job-1', lease_token: 'lease-1', outcome: 'retry', error: 'HTTP_503', retry_after_seconds: 30 },
    ]);
  });

  it('requests a new send after a rate-limited receipt and sends it on the next invocation', async () => {
    // Model the database contract: retry_send queues a job once its backoff is due.
    let queued = false;
    let receiptAvailable = true;
    const rpc = jest.fn(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'push_claim_send_batch_v2') {
        if (!queued) return [];
        queued = false;
        return [job(1, 2)];
      }
      if (fn === 'push_claim_receipt_batch') {
        if (!receiptAvailable) return [];
        receiptAvailable = false;
        return [receiptJob(1)];
      }
      if (fn === 'push_finalize_receipts') {
        expect(args.p_results).toEqual([{ job_id: 'job-1', lease_token: 'rlease-1', outcome: 'retry_send', error: 'MessageRateExceeded' }]);
        queued = true;
      }
      return 0;
    });
    const fetch: FetchLike = jest.fn(async (url) => ({
      status: 200,
      json: async () => url === EXPO_RECEIPTS_URL
        ? { data: { 'ticket-1': { status: 'error', details: { error: 'MessageRateExceeded' } } } }
        : { data: [{ status: 'ok', id: 'new-ticket' }] },
    }));
    const first = await runDispatch({ rpc, fetch });
    expect(first).toMatchObject({ retried: 1, handedOff: 0, failed: 0, receiptsPending: 0 });
    const second = await runDispatch({ rpc, fetch });
    expect(second).toMatchObject({ claimed: 1, ticketed: 1 });
    expect((fetch as jest.Mock).mock.calls.map((call) => call[0])).toEqual([EXPO_RECEIPTS_URL, EXPO_SEND_URL]);
    expect(rpc).toHaveBeenCalledWith('push_finalize_send', { p_results: [
      { job_id: 'job-1', lease_token: 'lease-1', outcome: 'ticketed', ticket_id: 'new-ticket' },
    ] });
  });

  it('does no Expo call at all when nothing is due', async () => {
    const { rpc } = fakeRpc([]);
    const fetch = jest.fn() as unknown as FetchLike;
    await runDispatch({ rpc, fetch });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps claiming full batches, up to the round limit', async () => {
    const full = Array.from({ length: 100 }, (_, i) => job(i));
    const { rpc } = fakeRpc([full, full, [job(500)]]);
    const fetch: FetchLike = async (_url, init) => ({
      status: 200,
      json: async () => ({
        data: (JSON.parse(init.body) as unknown[]).map((_, i) => ({ status: 'ok', id: `t${i}` })),
      }),
    });
    const stats = await runDispatch({ rpc, fetch });
    expect(stats.claimed).toBe(201);
  });

  it('survives a failing purge', async () => {
    const rpc = jest.fn(async (fn: string) => {
      if (fn === 'push_purge_stale') throw new Error('boom');
      return [];
    });
    await expect(runDispatch({ rpc, fetch: jest.fn() as unknown as FetchLike })).resolves.toBeDefined();
  });
});
