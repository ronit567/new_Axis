// The inbox is patched locally instead of rebuilt (see inboxPatch). These pin
// the two things that matter: the patch is only applied when it is exact, and a
// burst of events costs one rebuild.

import { QueryClient } from '@tanstack/react-query';
import {
  applyMessageToInbox,
  cancelInboxRefresh,
  clearUnreadInInbox,
  scheduleInboxRefresh,
} from '../inboxPatch';
import type { Conversation, Message } from '../../types';

const ME = 'me';

function conversation(
  partnerId: string,
  over: Partial<Conversation> = {},
): Conversation {
  return {
    partnerId,
    partner: { id: partnerId, name: partnerId, initials: 'P', avatarColor: '#000', avatarUrl: null },
    listingId: 'listing-1',
    listingTitle: 'Calculus textbook',
    listingPrice: 45,
    listingThumbUrl: null,
    listingSold: false,
    lastMessageMine: false,
    lastMessageId: 'old-' + partnerId,
    lastCreatedAt: '2026-02-01T10:00:00Z',
    lastMessage: 'old',
    lastMessageAt: '2d ago',
    unreadCount: 0,
    type: 'Buying',
    ...over,
  };
}

function message(over: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    listingId: 'listing-1',
    senderId: 'avery',
    receiverId: ME,
    body: 'Is this still available?',
    createdAt: new Date().toISOString(),
    readAt: null,
    ...over,
  };
}

describe('applyMessageToInbox', () => {
  it('updates the thread, counts the unread and moves it to the top', () => {
    const inbox = [conversation('blake', { lastCreatedAt: '2026-02-02T10:00:00Z' }), conversation('avery', { unreadCount: 2, lastMessageMine: true })];

    const next = applyMessageToInbox(inbox, message(), ME, true);

    expect(next?.map((c) => c.partnerId)).toEqual(['avery', 'blake']);
    expect(next?.[0]).toMatchObject({
      lastMessage: 'Is this still available?',
      lastMessageAt: 'just now',
      lastMessageMine: false,
      unreadCount: 3,
      listingTitle: 'Calculus textbook',
    });
    // The input is a cache value: it must not be mutated.
    expect(inbox[1].unreadCount).toBe(2);
  });

  it('keeps the newest preview when messages arrive in reverse order', () => {
    const newer = message({ id: 'b', body: 'later', createdAt: '2026-07-03T10:00:02Z' });
    const older = message({ id: 'a', body: 'earlier', createdAt: '2026-07-03T10:00:01Z' });
    const first = applyMessageToInbox([conversation('avery')], newer, ME, true);
    const both = applyMessageToInbox(first ?? undefined, older, ME, true);
    expect(both?.[0]).toMatchObject({
      lastMessage: 'later', lastMessageId: 'b', lastCreatedAt: newer.createdAt, unreadCount: 2,
    });
  });

  it('keys an own send by its receiver and never counts it as unread', () => {
    const inbox = [conversation('avery', { unreadCount: 1 })];
    const sent = message({ senderId: ME, receiverId: 'avery', body: 'Yes it is' });

    const next = applyMessageToInbox(inbox, sent, ME, false);

    expect(next?.[0]).toMatchObject({ lastMessage: 'Yes it is', lastMessageMine: true, unreadCount: 1 });
  });

  it('is idempotent for an own send that is applied on success and again on its echo', () => {
    const sent = message({ senderId: ME, receiverId: 'avery' });
    const once = applyMessageToInbox([conversation('avery')], sent, ME, false);
    const twice = applyMessageToInbox(once ?? undefined, sent, ME, false);

    expect(twice).toEqual(once);
  });

  it('declines when the inbox is not loaded', () => {
    expect(applyMessageToInbox(undefined, message(), ME, true)).toBeNull();
  });

  it('declines a first message from someone new: there is no row, and no profile in hand', () => {
    expect(applyMessageToInbox([conversation('blake')], message(), ME, true)).toBeNull();
  });

  it('declines a first message about a new listing from a known partner: that thread has no row yet', () => {
    // 0051: (listing, partner) is the thread. A known person asking about a
    // listing they have never messaged about is a NEW thread, whose title,
    // price and thumbnail are not in hand — so it needs a rebuild, not a patch
    // onto their existing thread.
    const inbox = [conversation('avery')];

    expect(applyMessageToInbox(inbox, message({ listingId: 'listing-2' }), ME, true)).toBeNull();
    expect(applyMessageToInbox(inbox, message({ listingId: null }), ME, true)).toBeNull();
  });

  it('patches only the thread whose listing matches, leaving the same partner\'s other thread alone', () => {
    const inbox = [
      conversation('avery', { listingId: 'listing-1', unreadCount: 1 }),
      conversation('avery', { listingId: 'listing-2', unreadCount: 4, lastMessage: 'lamp?' }),
    ];

    const next = applyMessageToInbox(inbox, message({ listingId: 'listing-2' }), ME, true);

    // The touched thread moves to the top with the new message and count...
    expect(next?.[0]).toMatchObject({
      listingId: 'listing-2',
      lastMessage: 'Is this still available?',
      unreadCount: 5,
    });
    // ...and the other conversation with the same person is untouched.
    expect(next?.[1]).toMatchObject({
      listingId: 'listing-1',
      lastMessage: 'old',
      unreadCount: 1,
    });
  });
});

describe('clearUnreadInInbox', () => {
  it('zeroes one thread and leaves the rest alone', () => {
    const inbox = [conversation('avery', { unreadCount: 4 }), conversation('blake', { unreadCount: 1 })];

    const next = clearUnreadInInbox(inbox, 'avery', 'listing-1');

    expect(next?.map((c) => c.unreadCount)).toEqual([0, 1]);
    expect(inbox[0].unreadCount).toBe(4);
  });

  it('leaves the same partner\'s other listing still unread', () => {
    // Opening the chat about one listing only stamps read receipts on that
    // listing's messages (markConversationRead is scoped the same way), so the
    // badge on their other conversation must survive.
    const inbox = [
      conversation('avery', { listingId: 'listing-1', unreadCount: 4 }),
      conversation('avery', { listingId: 'listing-2', unreadCount: 3 }),
    ];

    const next = clearUnreadInInbox(inbox, 'avery', 'listing-1');

    expect(next?.map((c) => c.unreadCount)).toEqual([0, 3]);
  });

  it('clears the listing-less thread when asked for it by null', () => {
    const inbox = [
      conversation('avery', { listingId: null, unreadCount: 2 }),
      conversation('avery', { listingId: 'listing-1', unreadCount: 5 }),
    ];

    expect(clearUnreadInInbox(inbox, 'avery', null)?.map((c) => c.unreadCount)).toEqual([0, 5]);
  });

  it('returns the same array when there is nothing to clear', () => {
    const inbox = [conversation('avery')];

    expect(clearUnreadInInbox(inbox, 'avery', 'listing-1')).toBe(inbox);
    expect(clearUnreadInInbox(inbox, 'nobody', 'listing-1')).toBe(inbox);
    expect(clearUnreadInInbox(inbox, 'avery', 'listing-2')).toBe(inbox);
    expect(clearUnreadInInbox(undefined, 'avery', 'listing-1')).toBeUndefined();
  });
});

describe('scheduleInboxRefresh', () => {
  let client: QueryClient;
  let invalidate: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    invalidate = jest.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  });

  afterEach(() => {
    cancelInboxRefresh();
    client.clear();
    jest.useRealTimers();
  });

  it('turns a burst of events into one rebuild', () => {
    // Opening a thread with 30 unread echoes back as 30 UPDATE events.
    for (let i = 0; i < 30; i += 1) {
      scheduleInboxRefresh(client, ME);
      jest.advanceTimersByTime(20);
    }
    expect(invalidate).not.toHaveBeenCalled();

    jest.advanceTimersByTime(600);

    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['conversations', ME] });
  });

  it('still refreshes during a stream that never pauses', () => {
    // An event every 500ms would hold a plain debounce open forever.
    for (let elapsed = 0; elapsed < 3000; elapsed += 500) {
      scheduleInboxRefresh(client, ME);
      jest.advanceTimersByTime(500);
    }

    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('can be cancelled, so a pending refresh does not fire after sign-out', () => {
    scheduleInboxRefresh(client, ME);
    cancelInboxRefresh();
    jest.advanceTimersByTime(5000);

    expect(invalidate).not.toHaveBeenCalled();
  });
});

it('keeps the latest preview when an older unread message arrives late', () => {
  const latest = message({ body: 'later', id: 'b' });
  const inbox = applyMessageToInbox([conversation('avery')], latest, ME, true);
  const next = applyMessageToInbox(inbox!, { ...latest, body: 'earlier', id: 'a' }, ME, true);
  expect(next?.[0]).toMatchObject({ lastMessage: 'later', unreadCount: 2 });
});

it('counts a repeated realtime insert only once without a cached thread', () => {
  const incoming = message();
  const first = applyMessageToInbox([conversation('avery')], incoming, ME, true)!;
  const repeat = applyMessageToInbox(first, incoming, ME, true);
  expect(first[0].unreadCount).toBe(1);
  expect(repeat).toEqual(first);
});
