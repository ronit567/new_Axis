jest.mock('../../../lib/supabase', () => ({ supabase: {} }));

import { createTapCoordinator, PENDING_TAP_TTL_MS, type TapEnvironment, type PushTarget } from '../tapCoordinator';
import type { PushResponse } from '../native';
import type { MessagePushTarget } from '../../../repositories/PushRepository';

const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MESSAGE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const READY: TapEnvironment = { authResolved: true, readyUserId: ME, navigatorReady: true };
const COLD: TapEnvironment = { authResolved: false, readyUserId: null, navigatorReady: false };

const target: MessagePushTarget = {
  listingId: null,
  partnerId: OTHER,
  partner: { id: OTHER, name: 'Sam', initials: 'S', avatarColor: '#000' },
};

function tap(overrides: Partial<PushResponse> & { recipient?: string } = {}): PushResponse {
  return {
    id: overrides.id ?? 'notif-1',
    isDefaultAction: overrides.isDefaultAction ?? true,
    data: overrides.data ?? {
      v: 1,
      type: 'message',
      message_id: MESSAGE,
      recipient_id: overrides.recipient ?? ME,
    },
  };
}

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function setup(resolveResult: PushTarget | null | Error = target) {
  let clock = 0;
  const resolve = jest.fn(async () => {
    if (resolveResult instanceof Error) throw resolveResult;
    return resolveResult;
  });
  const openChat = jest.fn();
  const openListing = jest.fn();
  const openFallback = jest.fn();
  const consumed = jest.fn();
  const coordinator = createTapCoordinator({
    resolve,
    openChat,
    openListing,
    openFallback,
    consumed,
    now: () => clock,
  });
  return {
    coordinator,
    resolve,
    openChat,
    openListing,
    openFallback,
    consumed,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('push tap coordinator', () => {
  it('resolves a saved listing update under the signed-in recipient', async () => {
    const t = setup({ open: 'listing', listingId: OTHER, notificationId: MESSAGE });
    t.coordinator.update(READY);
    t.coordinator.receive(tap({ data: { v: 1, type: 'listing', notification_id: MESSAGE, recipient_id: ME } }));
    await settle();
    expect(t.resolve).toHaveBeenCalledWith({ type: 'listing', notificationId: MESSAGE, recipientId: ME }, ME);
    expect(t.openListing).toHaveBeenCalledWith({ open: 'listing', listingId: OTHER, notificationId: MESSAGE }, ME);
    expect(t.openChat).not.toHaveBeenCalled();
  });

  it('cold start: holds the tap until auth, the profile and the signed-in navigator are all ready', async () => {
    const t = setup();
    t.coordinator.update(COLD);
    t.coordinator.receive(tap());
    await settle();
    expect(t.resolve).not.toHaveBeenCalled();

    t.coordinator.update({ authResolved: true, readyUserId: null, navigatorReady: false });
    await settle();
    expect(t.resolve).not.toHaveBeenCalled();

    // Profile loaded, but the navigator has not swapped to the signed-in group yet.
    t.coordinator.update({ authResolved: true, readyUserId: ME, navigatorReady: false });
    await settle();
    expect(t.resolve).not.toHaveBeenCalled();
    expect(t.coordinator.hasPending()).toBe(true);

    t.coordinator.update(READY);
    await settle();
    expect(t.resolve).toHaveBeenCalledWith(
      { type: 'message', messageId: MESSAGE, recipientId: ME },
      ME,
    );
    expect(t.openChat).toHaveBeenCalledWith(target);
    expect(t.consumed).toHaveBeenCalled();
  });

  it('warm tap routes immediately', async () => {
    const t = setup();
    t.coordinator.update(READY);
    t.coordinator.receive(tap());
    await settle();
    expect(t.openChat).toHaveBeenCalledTimes(1);
  });

  it('routes a listing-less thread with its null listing id intact', async () => {
    const t = setup({ ...target, listingId: null });
    t.coordinator.update(READY);
    t.coordinator.receive(tap());
    await settle();
    expect(t.openChat.mock.calls[0][0].listingId).toBeNull();
  });

  it('deduplicates the same response delivered twice (last-response + listener)', async () => {
    const t = setup();
    t.coordinator.update(READY);
    t.coordinator.receive(tap({ id: 'same' }));
    t.coordinator.receive(tap({ id: 'same' }));
    await settle();
    expect(t.resolve).toHaveBeenCalledTimes(1);
    expect(t.openChat).toHaveBeenCalledTimes(1);
  });

  it('rejects a push addressed to a different account, without looking it up', async () => {
    const t = setup();
    t.coordinator.update(READY);
    t.coordinator.receive(tap({ recipient: OTHER }));
    await settle();
    expect(t.resolve).not.toHaveBeenCalled();
    expect(t.openChat).not.toHaveBeenCalled();
    expect(t.openFallback).not.toHaveBeenCalled();
    expect(t.consumed).toHaveBeenCalled();
  });

  it('a tap held while signed out is dropped if a different account signs in', async () => {
    const t = setup();
    t.coordinator.update({ authResolved: true, readyUserId: null, navigatorReady: false });
    t.coordinator.receive(tap());
    await settle();
    t.coordinator.update({ authResolved: true, readyUserId: OTHER, navigatorReady: true });
    await settle();
    expect(t.resolve).not.toHaveBeenCalled();
    expect(t.coordinator.hasPending()).toBe(false);
  });

  it('ignores malformed payloads and non-default actions', async () => {
    const t = setup();
    t.coordinator.update(READY);
    t.coordinator.receive(tap({ id: 'bad', data: { v: 1, type: 'message', message_id: 'nope' } }));
    t.coordinator.receive(tap({ id: 'dismiss', isDefaultAction: false }));
    await settle();
    expect(t.resolve).not.toHaveBeenCalled();
  });

  it('falls back to Notifications when the message is gone or the sender is blocked', async () => {
    const t = setup(null);
    t.coordinator.update(READY);
    t.coordinator.receive(tap());
    await settle();
    expect(t.openChat).not.toHaveBeenCalled();
    expect(t.openFallback).toHaveBeenCalledTimes(1);
  });

  it('falls back to Notifications when the lookup fails', async () => {
    const t = setup(new Error('offline'));
    t.coordinator.update(READY);
    t.coordinator.receive(tap());
    await settle();
    expect(t.openFallback).toHaveBeenCalledTimes(1);
  });

  it('drops the tap if the account changes while the lookup is in flight', async () => {
    let finish!: (v: MessagePushTarget) => void;
    const t = setup();
    t.resolve.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    t.coordinator.update(READY);
    t.coordinator.receive(tap());
    await settle();
    t.coordinator.update({ authResolved: true, readyUserId: null, navigatorReady: false });
    finish(target);
    await settle();
    expect(t.openChat).not.toHaveBeenCalled();
    expect(t.openFallback).not.toHaveBeenCalled();
  });

  it('expires a tap that waited too long', async () => {
    const t = setup();
    t.coordinator.update(COLD);
    t.coordinator.receive(tap());
    t.advance(PENDING_TAP_TTL_MS + 1);
    t.coordinator.update(READY);
    await settle();
    expect(t.resolve).not.toHaveBeenCalled();
  });
});
