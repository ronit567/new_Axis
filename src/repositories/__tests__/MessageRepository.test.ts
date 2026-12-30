// MessageRepository (AX-113): mocks `supabase.from(...)` as a thenable chain,
// same approach as ListingRepository.test.ts, extended with the extra
// chainable methods (or/limit/is/in/update/insert/single) MessageRepository uses.

import type { ConversationListRow, ListingRow, MessageRow, ProfileRow } from '../../types/database';

type QueryResult<T> = { data: T | null; error: unknown };

function makeQueryBuilder<T>(result: QueryResult<T>, singleResult?: QueryResult<any>) {
  const builder: any = {
    select: jest.fn(() => builder),
    or: jest.fn(() => builder),
    order: jest.fn(() => builder),
    limit: jest.fn(() => builder),
    is: jest.fn(() => builder),
    eq: jest.fn(() => builder),
    in: jest.fn(() => builder),
    update: jest.fn(() => builder),
    insert: jest.fn(() => builder),
    upsert: jest.fn(() => Promise.resolve(result)),
    gt: jest.fn(() => builder),
    single: jest.fn(() => Promise.resolve(singleResult ?? result)),
    maybeSingle: jest.fn(() => Promise.resolve(singleResult ?? result)),
    then: (resolve: (value: QueryResult<T>) => unknown) => resolve(result),
  };
  return builder;
}

const mockFrom = jest.fn();
const mockChannel = jest.fn();
const mockRemoveChannel = jest.fn();

jest.mock('../../lib/supabase', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    channel: (...args: unknown[]) => mockChannel(...args),
    removeChannel: (...args: unknown[]) => mockRemoveChannel(...args),
  },
}));

import { MessageRepository, MESSAGE_PAGE_LIMIT } from '../MessageRepository';

function makeMessageRow(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: 'm1',
    listing_id: 'lst1',
    sender_id: 'p1',
    receiver_id: 'me',
    body: 'Hello',
    created_at: '2026-07-01T10:00:00.000Z',
    read_at: null,
    ...overrides,
  };
}

function makeConversationListRow(overrides: Partial<ConversationListRow> = {}): ConversationListRow {
  return {
    id: 'm1',
    listing_id: 'lst1',
    sender_id: 'p1',
    receiver_id: 'me',
    body: 'Hello',
    created_at: '2026-07-01T10:00:00.000Z',
    read_at: null,
    partner_id: 'p1',
    unread_count: 0,
    ...overrides,
  };
}

function makeProfileRow(overrides: Partial<ProfileRow> = {}): ProfileRow {
  return {
    id: 'p1',
    name: 'Priya S.',
    initials: 'PS',
    program: 'BMOS',
    year: 2,
    location: 'Elgin Hall',
    bio: null,
    avatar_url: null,
    avatar_color: '#5C2D91',
    verified: true,
    reply_time: '~1h',
    created_at: '2024-09-15T10:00:00.000Z',
    ...overrides,
  };
}

function makeListingRow(overrides: Partial<ListingRow> = {}): ListingRow {
  return {
    id: 'lst1',
    seller_id: 'me',
    title: 'Organic Chem 2 textbook',
    description: 'Great condition.',
    price: 45,
    is_free: false,
    is_trade: false,
    condition: 'Good',
    category: 'Textbooks',
    pickup: 'UCC, Room 110',
    image_urls: [],
    thumb_urls: [],
    status: 'active',
    views: 22,
    created_at: '2026-06-29T12:00:00.000Z',
    ...overrides,
  };
}

function mockTables(map: Record<string, any>) {
  // getMessages also asks conversation_hides whether this thread was deleted
  // (0052). Almost no test cares, so "never hidden" is the default and a test
  // that does care passes its own builder.
  const withDefaults: Record<string, any> = {
    conversation_hides: makeQueryBuilder<{ hidden_at: string } | null>({
      data: null,
      error: null,
    }),
    ...map,
  };
  mockFrom.mockImplementation((table: string) => {
    if (table in withDefaults) return withDefaults[table];
    throw new Error(`Unexpected table: ${table}`);
  });
  return withDefaults;
}

beforeEach(() => {
  mockFrom.mockReset();
  mockChannel.mockReset();
  mockRemoveChannel.mockReset();
});

describe('MessageRepository.getConversations', () => {
  it('queries the conversation_list view ordered newest-first and maps a row to a Conversation', async () => {
    const row = makeConversationListRow({
      id: 'm1',
      listing_id: 'lst1',
      sender_id: 'p1',
      receiver_id: 'me',
      body: 'Newest',
      partner_id: 'p1',
      unread_count: 2,
    });
    const conversationListBuilder = makeQueryBuilder<ConversationListRow[]>({ data: [row], error: null });
    mockTables({
      conversation_list: conversationListBuilder,
      profiles: makeQueryBuilder<ProfileRow[]>({ data: [makeProfileRow({ id: 'p1' })], error: null }),
      listings: makeQueryBuilder<ListingRow[]>({
        data: [makeListingRow({ id: 'lst1', seller_id: 'p1' })],
        error: null,
      }),
    });

    const result = await MessageRepository.getConversations('me');

    expect(mockFrom).toHaveBeenCalledWith('conversation_list');
    expect(conversationListBuilder.order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(result).toHaveLength(1);
    expect(result[0].lastMessage).toBe('Newest');
    expect(result[0].unreadCount).toBe(2);
  });

  it('drops a self-thread (partner is the caller) so pre-0025 rows cannot reopen a chat with yourself', async () => {
    const rows = [
      makeConversationListRow({ id: 'm1', sender_id: 'me', receiver_id: 'me', partner_id: 'me' }),
      makeConversationListRow({ id: 'm2', sender_id: 'p1', receiver_id: 'me', partner_id: 'p1' }),
    ];
    mockTables({
      conversation_list: makeQueryBuilder<ConversationListRow[]>({ data: rows, error: null }),
      profiles: makeQueryBuilder<ProfileRow[]>({
        data: [makeProfileRow({ id: 'me' }), makeProfileRow({ id: 'p1' })],
        error: null,
      }),
      listings: makeQueryBuilder<ListingRow[]>({ data: [makeListingRow({ id: 'lst1' })], error: null }),
    });

    const result = await MessageRepository.getConversations('me');

    expect(result).toHaveLength(1);
    expect(result[0].partnerId).toBe('p1');
  });

  it('keeps two listings with the same partner as two separate threads (0051)', async () => {
    // The view emits one row per (listing, partner). Messaging one person
    // about two of their listings must survive as TWO conversations, each with
    // its own last message, its own unread count and its own listing — this is
    // the regression 0026 introduced and 0051 undoes.
    const rows = [
      makeConversationListRow({
        id: 'm2',
        listing_id: 'lst2',
        sender_id: 'p1',
        receiver_id: 'me',
        partner_id: 'p1',
        body: 'About the lamp',
        unread_count: 1,
      }),
      makeConversationListRow({
        id: 'm1',
        listing_id: 'lst1',
        sender_id: 'p1',
        receiver_id: 'me',
        partner_id: 'p1',
        body: 'About the textbook',
        unread_count: 3,
      }),
    ];
    mockTables({
      conversation_list: makeQueryBuilder<ConversationListRow[]>({ data: rows, error: null }),
      profiles: makeQueryBuilder<ProfileRow[]>({ data: [makeProfileRow({ id: 'p1' })], error: null }),
      listings: makeQueryBuilder<ListingRow[]>({
        data: [
          makeListingRow({ id: 'lst2', title: 'Desk lamp' }),
          makeListingRow({ id: 'lst1', title: 'Organic Chem 2 textbook' }),
        ],
        error: null,
      }),
    });

    const result = await MessageRepository.getConversations('me');

    expect(result).toHaveLength(2);
    expect(result.every((c) => c.partnerId === 'p1')).toBe(true);
    expect(result.map((c) => c.listingId)).toEqual(['lst2', 'lst1']);
    expect(result.map((c) => c.listingTitle)).toEqual(['Desk lamp', 'Organic Chem 2 textbook']);
    expect(result.map((c) => c.lastMessage)).toEqual(['About the lamp', 'About the textbook']);
    expect(result.map((c) => c.unreadCount)).toEqual([1, 3]);
  });

  it('hydrates the listing thumbnail the inbox row is labelled with, falling back to the full-res image', async () => {
    const rows = [
      makeConversationListRow({ id: 'm1', listing_id: 'lst1', partner_id: 'p1' }),
      makeConversationListRow({ id: 'm2', listing_id: 'lst2', partner_id: 'p2' }),
      makeConversationListRow({ id: 'm3', listing_id: 'lst3', partner_id: 'p3' }),
    ];
    mockTables({
      conversation_list: makeQueryBuilder<ConversationListRow[]>({ data: rows, error: null }),
      profiles: makeQueryBuilder<ProfileRow[]>({
        data: [makeProfileRow({ id: 'p1' }), makeProfileRow({ id: 'p2' }), makeProfileRow({ id: 'p3' })],
        error: null,
      }),
      listings: makeQueryBuilder<ListingRow[]>({
        data: [
          makeListingRow({
            id: 'lst1',
            thumb_urls: ['https://cdn/thumb1.jpg'],
            image_urls: ['https://cdn/full1.jpg'],
          }),
          // Pre-0023 row (or one whose thumbs an approved photo edit cleared).
          makeListingRow({ id: 'lst2', thumb_urls: [], image_urls: ['https://cdn/full2.jpg'] }),
          // No photos at all — the row falls back to the placeholder colour.
          makeListingRow({ id: 'lst3', thumb_urls: [], image_urls: [] }),
        ],
        error: null,
      }),
    });

    const result = await MessageRepository.getConversations('me');
    const byListing = new Map(result.map((c) => [c.listingId, c]));

    expect(byListing.get('lst1')?.listingThumbUrl).toBe('https://cdn/thumb1.jpg');
    expect(byListing.get('lst2')?.listingThumbUrl).toBe('https://cdn/full2.jpg');
    expect(byListing.get('lst3')?.listingThumbUrl).toBeNull();
    // Every thread with a listing gets a stable placeholder colour, even the
    // photoless one, so the rows are visually distinguishable.
    expect(byListing.get('lst3')?.listingImageColor).toEqual(expect.stringMatching(/^#[0-9A-F]{6}$/i));
  });

  it('preserves the view row order in the returned conversations', async () => {
    const rows = [
      makeConversationListRow({ id: 'm1', listing_id: 'lst1', sender_id: 'p1', receiver_id: 'me', partner_id: 'p1' }),
      makeConversationListRow({ id: 'm2', listing_id: 'lst2', sender_id: 'p2', receiver_id: 'me', partner_id: 'p2' }),
      makeConversationListRow({ id: 'm3', listing_id: 'lst3', sender_id: 'p3', receiver_id: 'me', partner_id: 'p3' }),
    ];
    mockTables({
      conversation_list: makeQueryBuilder<ConversationListRow[]>({ data: rows, error: null }),
      profiles: makeQueryBuilder<ProfileRow[]>({
        data: [makeProfileRow({ id: 'p1' }), makeProfileRow({ id: 'p2' }), makeProfileRow({ id: 'p3' })],
        error: null,
      }),
      listings: makeQueryBuilder<ListingRow[]>({
        data: [makeListingRow({ id: 'lst1' }), makeListingRow({ id: 'lst2' }), makeListingRow({ id: 'lst3' })],
        error: null,
      }),
    });

    const result = await MessageRepository.getConversations('me');

    expect(result.map((c) => c.listingId)).toEqual(['lst1', 'lst2', 'lst3']);
  });

  it('drops a conversation entirely when its partner profile is missing (RLS-hidden = blocked)', async () => {
    const rows = [
      makeConversationListRow({ id: 'm1', listing_id: 'lst1', sender_id: 'p1', receiver_id: 'me', partner_id: 'p1' }),
      makeConversationListRow({ id: 'm2', listing_id: 'lst2', sender_id: 'p2', receiver_id: 'me', partner_id: 'p2' }),
    ];
    mockTables({
      conversation_list: makeQueryBuilder<ConversationListRow[]>({ data: rows, error: null }),
      // p2 is absent from the profiles response.
      profiles: makeQueryBuilder<ProfileRow[]>({ data: [makeProfileRow({ id: 'p1' })], error: null }),
      listings: makeQueryBuilder<ListingRow[]>({
        data: [makeListingRow({ id: 'lst1' }), makeListingRow({ id: 'lst2' })],
        error: null,
      }),
    });

    const result = await MessageRepository.getConversations('me');

    expect(result).toHaveLength(1);
    expect(result[0].partnerId).toBe('p1');
  });

  it('marks a conversation Selling for the user\'s own listing, Buying for someone else\'s, and Buying when the listing is missing', async () => {
    const rows = [
      makeConversationListRow({ id: 'm1', listing_id: 'lst1', sender_id: 'p1', receiver_id: 'me', partner_id: 'p1' }),
      makeConversationListRow({ id: 'm2', listing_id: 'lst2', sender_id: 'p2', receiver_id: 'me', partner_id: 'p2' }),
      makeConversationListRow({ id: 'm3', listing_id: 'lst3', sender_id: 'p3', receiver_id: 'me', partner_id: 'p3' }),
    ];
    mockTables({
      conversation_list: makeQueryBuilder<ConversationListRow[]>({ data: rows, error: null }),
      profiles: makeQueryBuilder<ProfileRow[]>({
        data: [makeProfileRow({ id: 'p1' }), makeProfileRow({ id: 'p2' }), makeProfileRow({ id: 'p3' })],
        error: null,
      }),
      listings: makeQueryBuilder<ListingRow[]>({
        data: [
          makeListingRow({ id: 'lst1', seller_id: 'me' }),
          makeListingRow({ id: 'lst2', seller_id: 'p2' }),
          // lst3 is absent (RLS-hidden or deleted) — the thread still renders.
        ],
        error: null,
      }),
    });

    const result = await MessageRepository.getConversations('me');
    const byListing = new Map(result.map((c) => [c.listingId, c]));

    expect(byListing.get('lst1')?.type).toBe('Selling');
    expect(byListing.get('lst2')?.type).toBe('Buying');
    const missing = byListing.get('lst3');
    expect(missing?.type).toBe('Buying');
    expect(missing?.listingTitle).toBeNull();
    expect(missing?.listingPrice).toBeNull();
    expect(missing?.listingThumbUrl).toBeNull();
    // The colour is seeded from the id on the message, so an unreadable
    // listing still gets one — MessagesScreen has something to render.
    expect(missing?.listingImageColor).toEqual(expect.stringMatching(/^#[0-9A-F]{6}$/i));
  });

  it('returns [] without a second round of profile/listing fetches when the view has no rows', async () => {
    mockTables({
      conversation_list: makeQueryBuilder<ConversationListRow[]>({ data: [], error: null }),
    });

    const result = await MessageRepository.getConversations('me');

    expect(result).toEqual([]);
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });

  it('skips the listings fetch when every view row has a null listing_id', async () => {
    const rows = [
      makeConversationListRow({ id: 'm1', listing_id: null, sender_id: 'p1', receiver_id: 'me', partner_id: 'p1' }),
    ];
    mockTables({
      conversation_list: makeQueryBuilder<ConversationListRow[]>({ data: rows, error: null }),
      profiles: makeQueryBuilder<ProfileRow[]>({ data: [makeProfileRow({ id: 'p1' })], error: null }),
    });

    const result = await MessageRepository.getConversations('me');

    expect(mockFrom).toHaveBeenCalledWith('conversation_list');
    expect(mockFrom).toHaveBeenCalledWith('profiles');
    expect(mockFrom).not.toHaveBeenCalledWith('listings');
    expect(result).toHaveLength(1);
    expect(result[0].listingTitle).toBeNull();
    expect(result[0].listingPrice).toBeNull();
    expect(result[0].listingThumbUrl).toBeNull();
    // No listing at all, so no listing colour: the row falls back to the
    // partner's avatar.
    expect(result[0].listingImageColor).toBeNull();
  });
});

describe('MessageRepository.getMessages', () => {
  // sender_id/receiver_id are uuid columns; getMessages requires UUID ids
  // because it embeds them into PostgREST's `.or()` filter grammar.
  const PARTNER_ID = '11111111-1111-4111-8111-111111111111';
  const USER_ID = '22222222-2222-4222-8222-222222222222';
  const LISTING_ID = '33333333-3333-4333-8333-333333333333';

  it('queries both directions for ONE listing, capped to the newest rows, and returns them oldest-first', async () => {
    // The query fetches newest-first (so limit() keeps the most recent rows)
    // and getMessages reverses back to the ascending order the chat renders.
    // Both messages are about the same listing, because the thread is the
    // (listing, person) pair (0051) — the same partner's other listings are
    // other threads and must not be pulled in here.
    const older = makeMessageRow({
      id: 'm1',
      listing_id: LISTING_ID,
      sender_id: PARTNER_ID,
      receiver_id: USER_ID,
      body: 'Hi',
      read_at: null,
      created_at: '2026-07-01T12:00:00.000Z',
    });
    const newer = makeMessageRow({
      id: 'm2',
      listing_id: LISTING_ID,
      sender_id: USER_ID,
      receiver_id: PARTNER_ID,
      body: 'Hello!',
      read_at: null,
      created_at: '2026-07-01T12:01:00.000Z',
    });
    const messagesBuilder = makeQueryBuilder<MessageRow[]>({ data: [newer, older], error: null });
    mockTables({ messages: messagesBuilder });

    const result = await MessageRepository.getMessages(PARTNER_ID, USER_ID, LISTING_ID);

    expect(messagesBuilder.or).toHaveBeenCalledWith(
      `and(sender_id.eq.${USER_ID},receiver_id.eq.${PARTNER_ID}),` +
        `and(sender_id.eq.${PARTNER_ID},receiver_id.eq.${USER_ID})`,
    );
    // The listing filter is what splits one person's chats into threads.
    // Without it this reverts to 0026's merged per-person thread.
    expect(messagesBuilder.eq).toHaveBeenCalledWith('listing_id', LISTING_ID);
    expect(messagesBuilder.is).not.toHaveBeenCalled();
    expect(messagesBuilder.order).toHaveBeenNthCalledWith(1, 'created_at', { ascending: false });
    // id tiebreak keeps the cap boundary and chat order stable when rapid
    // sends share a created_at.
    expect(messagesBuilder.order).toHaveBeenNthCalledWith(2, 'id', { ascending: false });
    expect(messagesBuilder.limit).toHaveBeenCalledWith(MESSAGE_PAGE_LIMIT);
    expect(result.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(result[0]).toEqual({
      id: 'm1',
      listingId: LISTING_ID,
      senderId: PARTNER_ID,
      receiverId: USER_ID,
      body: 'Hi',
      createdAt: older.created_at,
      readAt: null,
    });
  });

  it('asks for listing_id IS NULL — not "no filter" — for the listing-less thread', async () => {
    // The null bucket is a thread like any other. Dropping the filter here
    // would make it a catch-all that swallowed every other listing's messages.
    const messagesBuilder = makeQueryBuilder<MessageRow[]>({ data: [], error: null });
    mockTables({ messages: messagesBuilder });

    await MessageRepository.getMessages(PARTNER_ID, USER_ID, null);

    expect(messagesBuilder.is).toHaveBeenCalledWith('listing_id', null);
    expect(messagesBuilder.eq).not.toHaveBeenCalled();
  });

  it('rejects a non-UUID partnerId before issuing any query, so injected PostgREST filter syntax cannot reach `.or()`', async () => {
    const messagesBuilder = makeQueryBuilder<MessageRow[]>({ data: [], error: null });
    mockTables({ messages: messagesBuilder });

    await expect(
      MessageRepository.getMessages(
        `${PARTNER_ID}),and(sender_id.eq.${USER_ID}`,
        USER_ID,
        LISTING_ID,
      ),
    ).rejects.toThrow(/partnerId must be a UUID/);
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe('MessageRepository.hideConversation', () => {
  const PARTNER_ID = '11111111-1111-4111-8111-111111111111';
  const USER_ID = '22222222-2222-4222-8222-222222222222';
  const LISTING_ID = '33333333-3333-4333-8333-333333333333';

  it('upserts a hide mark for the thread, keyed so a second delete moves it forward', async () => {
    const hides = makeQueryBuilder<null>({ data: null, error: null });
    mockTables({ conversation_hides: hides });

    await MessageRepository.hideConversation(USER_ID, PARTNER_ID, LISTING_ID);

    const [row, options] = hides.upsert.mock.calls[0];
    expect(row).toMatchObject({
      user_id: USER_ID,
      partner_id: PARTNER_ID,
      listing_id: LISTING_ID,
    });
    expect(typeof row.hidden_at).toBe('string');
    // Without onConflict naming the unique constraint's columns, deleting an
    // already-deleted thread would fail instead of clearing what arrived since.
    expect(options).toEqual({ onConflict: 'user_id,partner_id,listing_id' });
  });

  it('carries a null listing through, so the listing-less bucket can be deleted', async () => {
    const hides = makeQueryBuilder<null>({ data: null, error: null });
    mockTables({ conversation_hides: hides });

    await MessageRepository.hideConversation(USER_ID, PARTNER_ID, null);

    expect(hides.upsert.mock.calls[0][0]).toMatchObject({ listing_id: null });
  });

  it('never touches the messages table — the other participant keeps the thread', async () => {
    const hides = makeQueryBuilder<null>({ data: null, error: null });
    mockTables({ conversation_hides: hides });

    await MessageRepository.hideConversation(USER_ID, PARTNER_ID, LISTING_ID);

    expect(mockFrom).not.toHaveBeenCalledWith('messages');
  });

  it('rejects a non-uuid partner id before reaching the network', async () => {
    mockTables({});
    await expect(
      MessageRepository.hideConversation(USER_ID, 'not-a-uuid', null),
    ).rejects.toThrow();
  });
});

describe('MessageRepository.getMessages hide filtering', () => {
  const PARTNER_ID = '11111111-1111-4111-8111-111111111111';
  const USER_ID = '22222222-2222-4222-8222-222222222222';
  const LISTING_ID = '33333333-3333-4333-8333-333333333333';

  it('only asks for messages newer than the hide mark when the thread was deleted', async () => {
    const messages = makeQueryBuilder<MessageRow[]>({ data: [], error: null });
    const hides = makeQueryBuilder<{ hidden_at: string }>({
      data: { hidden_at: '2026-07-01T12:00:00.000Z' },
      error: null,
    });
    mockTables({ messages, conversation_hides: hides });

    await MessageRepository.getMessages(PARTNER_ID, USER_ID, LISTING_ID);

    // A reply brings the thread back, but it comes back empty of what the
    // user cleared — not with the whole history restored.
    expect(messages.gt).toHaveBeenCalledWith('created_at', '2026-07-01T12:00:00.000Z');
  });

  it('applies no time filter when the thread was never deleted', async () => {
    const messages = makeQueryBuilder<MessageRow[]>({ data: [], error: null });
    mockTables({ messages });

    await MessageRepository.getMessages(PARTNER_ID, USER_ID, LISTING_ID);

    expect(messages.gt).not.toHaveBeenCalled();
  });

  // Schema lag: a build reaches TestFlight independently of `supabase db
  // push`, so a shipped client can be asking a database that has never seen
  // 0052. That is exactly what happened in production — the hide lookup threw
  // and the whole chat screen showed "Couldn't load messages" for messages
  // that were sitting in public.messages, readable, the whole time.
  it('still loads the conversation, unfiltered, when conversation_hides does not exist yet (0052 unapplied)', async () => {
    const row = makeMessageRow({ id: 'm1', body: 'Is this still available?' });
    const messages = makeQueryBuilder<MessageRow[]>({ data: [row], error: null });
    const hides = makeQueryBuilder<null>({
      data: null,
      error: {
        code: 'PGRST205',
        message: "Could not find the table 'public.conversation_hides' in the schema cache",
        details: null,
        hint: null,
      },
    });
    mockTables({ messages, conversation_hides: hides });

    const result = await MessageRepository.getMessages(PARTNER_ID, USER_ID, LISTING_ID);

    // The optional feature degrades: no hide filter, and the messages load.
    expect(messages.gt).not.toHaveBeenCalled();
    expect(result).toHaveLength(1);
    expect(result[0].body).toBe('Is this still available?');
  });

  it('degrades the same way when the table exists but its grants were never issued', async () => {
    // A half-applied migration: RLS denying a row returns zero rows rather
    // than an error, so a 42501 can only mean the GRANT to `authenticated`
    // did not run. Same root cause, same safe default.
    const messages = makeQueryBuilder<MessageRow[]>({ data: [makeMessageRow()], error: null });
    const hides = makeQueryBuilder<null>({
      data: null,
      error: { code: '42501', message: 'permission denied for table conversation_hides' },
    });
    mockTables({ messages, conversation_hides: hides });

    await expect(
      MessageRepository.getMessages(PARTNER_ID, USER_ID, LISTING_ID),
    ).resolves.toHaveLength(1);
    expect(messages.gt).not.toHaveBeenCalled();
  });

  it('still fails the read when the hide lookup could not reach the server', async () => {
    // The other half of the contract. postgrest-js reports an unanswered
    // request with an empty code; the answer is unknown, a retry may well get
    // one, and the user is owed the "try again" state. Treating it as "not
    // hidden" would also put a deleted thread's history back on screen
    // whenever the network wobbled.
    const messages = makeQueryBuilder<MessageRow[]>({ data: [], error: null });
    const hides = makeQueryBuilder<null>({
      data: null,
      error: { code: '', message: 'FetchError: Network request failed', status: 0 },
    });
    mockTables({ messages, conversation_hides: hides });

    await expect(
      MessageRepository.getMessages(PARTNER_ID, USER_ID, LISTING_ID),
    ).rejects.toMatchObject({ message: 'FetchError: Network request failed' });
  });

  it('still fails the read on a database error that is not about a missing object', async () => {
    const messages = makeQueryBuilder<MessageRow[]>({ data: [], error: null });
    const hides = makeQueryBuilder<null>({
      data: null,
      error: { code: '57014', message: 'canceling statement due to statement timeout' },
    });
    mockTables({ messages, conversation_hides: hides });

    await expect(
      MessageRepository.getMessages(PARTNER_ID, USER_ID, LISTING_ID),
    ).rejects.toMatchObject({ code: '57014' });
  });
});

describe('MessageRepository.hideConversation under schema lag', () => {
  const PARTNER_ID = '11111111-1111-4111-8111-111111111111';
  const USER_ID = '22222222-2222-4222-8222-222222222222';

  it('reports a missing conversation_hides rather than pretending the delete worked', async () => {
    // Deliberately the opposite of the read above. The user pressed Delete and
    // nothing was recorded; swallowing this would have the app claim a delete
    // it did not perform, and the inbox row would vanish optimistically so the
    // claim would even look true until the next fetch.
    const hides = makeQueryBuilder<null>({
      data: null,
      error: {
        code: 'PGRST205',
        message: "Could not find the table 'public.conversation_hides' in the schema cache",
      },
    });
    mockTables({ conversation_hides: hides });

    await expect(
      MessageRepository.hideConversation(USER_ID, PARTNER_ID, null),
    ).rejects.toMatchObject({ code: 'PGRST205' });
  });
});

describe('MessageRepository.send', () => {
  it('inserts the client-generated id plus listing/sender/receiver/body and returns the mapped domain Message', async () => {
    const insertedRow = makeMessageRow({
      id: 'm-new',
      listing_id: 'lst1',
      sender_id: 'me',
      receiver_id: 'p1',
      body: 'Is this still available?',
      read_at: null,
    });
    const messagesBuilder = makeQueryBuilder<MessageRow[]>(
      { data: null, error: null },
      { data: insertedRow, error: null },
    );
    mockTables({ messages: messagesBuilder });

    const result = await MessageRepository.send('me', {
      id: 'm-new',
      listingId: 'lst1',
      receiverId: 'p1',
      body: 'Is this still available?',
    });

    expect(messagesBuilder.insert).toHaveBeenCalledWith({
      id: 'm-new',
      listing_id: 'lst1',
      sender_id: 'me',
      receiver_id: 'p1',
      body: 'Is this still available?',
    });
    expect(result).toEqual({
      id: 'm-new',
      listingId: 'lst1',
      senderId: 'me',
      receiverId: 'p1',
      body: 'Is this still available?',
      createdAt: insertedRow.created_at,
      readAt: null,
    });
  });

  it('inserts listing_id: null for a listing-less conversation', async () => {
    const insertedRow = makeMessageRow({ id: 'm-new', listing_id: null });
    const messagesBuilder = makeQueryBuilder<MessageRow[]>(
      { data: null, error: null },
      { data: insertedRow, error: null },
    );
    mockTables({ messages: messagesBuilder });

    await MessageRepository.send('me', {
      id: 'm-new',
      listingId: null,
      receiverId: 'p1',
      body: 'Hey',
    });

    expect(messagesBuilder.insert).toHaveBeenCalledWith(
      expect.objectContaining({ listing_id: null }),
    );
  });

  it('rejects a self-send (receiverId = senderId) before issuing any query', async () => {
    await expect(
      MessageRepository.send('me', {
        id: 'm-new',
        listingId: 'lst1',
        receiverId: 'me',
        body: 'talking to myself',
      }),
    ).rejects.toThrow('cannot send a message to yourself');
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe('MessageRepository.markConversationRead', () => {
  it('stamps read_at with an ISO string, scoped to receiver/sender/unread AND this listing (0051)', async () => {
    const messagesBuilder = makeQueryBuilder<null>({ data: null, error: null });
    mockTables({ messages: messagesBuilder });

    await MessageRepository.markConversationRead('p1', 'me', 'lst1', ['m1']);
    expect(messagesBuilder.in).toHaveBeenCalledWith('id', ['m1']);

    expect(messagesBuilder.update).toHaveBeenCalledWith({
      read_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
    });
    expect(messagesBuilder.eq).toHaveBeenCalledWith('receiver_id', 'me');
    expect(messagesBuilder.eq).toHaveBeenCalledWith('sender_id', 'p1');
    expect(messagesBuilder.is).toHaveBeenCalledWith('read_at', null);
    // The listing filter is the point: opening the chat about one listing must
    // not clear the unread badge on that person's other conversations.
    expect(messagesBuilder.eq).toHaveBeenCalledWith('listing_id', 'lst1');
  });

  it('scopes to listing_id IS NULL for the listing-less thread', async () => {
    const messagesBuilder = makeQueryBuilder<null>({ data: null, error: null });
    mockTables({ messages: messagesBuilder });

    await MessageRepository.markConversationRead('p1', 'me', null, ['m1']);

    expect(messagesBuilder.is).toHaveBeenCalledWith('listing_id', null);
    expect(messagesBuilder.eq).not.toHaveBeenCalledWith('listing_id', expect.anything());
  });
});

describe('MessageRepository.subscribeToMessages', () => {
  function makeChannelObj() {
    const channelObj: any = {
      on: jest.fn(() => channelObj),
      subscribe: jest.fn(() => channelObj),
    };
    return channelObj;
  }

  it('registers one filtered binding per event per participant side', () => {
    const channelObj = makeChannelObj();
    mockChannel.mockReturnValue(channelObj);

    MessageRepository.subscribeToMessages('me', { onInsert: jest.fn(), onUpdate: jest.fn() });

    // Topic carries a per-session suffix so a remount never reuses a
    // still-joined channel (which would throw on the second `.on()`).
    expect(mockChannel).toHaveBeenCalledWith(expect.stringMatching(/^messages-me-\d+$/));

    // Four, not two: postgres_changes filters can't express OR, and a
    // participant is either the sender or the receiver of a given row.
    expect(channelObj.on).toHaveBeenCalledTimes(4);

    const configs = channelObj.on.mock.calls.map((call: unknown[]) => call[1]);
    expect(channelObj.on.mock.calls.every((call: unknown[]) => call[0] === 'postgres_changes')).toBe(
      true,
    );

    // Every binding must be filtered. An unfiltered one silently reintroduces
    // the per-subscriber RLS fan-out this change exists to remove — and would
    // not fail any other assertion here.
    expect(configs).toEqual([
      { event: 'INSERT', schema: 'public', table: 'messages', filter: 'receiver_id=eq.me' },
      { event: 'INSERT', schema: 'public', table: 'messages', filter: 'sender_id=eq.me' },
      { event: 'UPDATE', schema: 'public', table: 'messages', filter: 'receiver_id=eq.me' },
      { event: 'UPDATE', schema: 'public', table: 'messages', filter: 'sender_id=eq.me' },
    ]);
  });

  it('delivers a message this user SENT, so a second device sees its own send', () => {
    const channelObj = makeChannelObj();
    mockChannel.mockReturnValue(channelObj);
    const onInsert = jest.fn();

    MessageRepository.subscribeToMessages('me', { onInsert, onUpdate: jest.fn() });

    // Binding 1 is the sender-side INSERT. Without it, a send made on one
    // device never reaches the same account's other devices.
    const senderInsert = channelObj.on.mock.calls[1][2];
    senderInsert({ new: makeMessageRow({ id: 'm-own', sender_id: 'me', receiver_id: 'p1' }) });

    expect(onInsert).toHaveBeenCalledWith(expect.objectContaining({ id: 'm-own', senderId: 'me' }));
  });

  it('delivers a read receipt on a message this user SENT', () => {
    const channelObj = makeChannelObj();
    mockChannel.mockReturnValue(channelObj);
    const onUpdate = jest.fn();

    MessageRepository.subscribeToMessages('me', { onInsert: jest.fn(), onUpdate });

    // Binding 3 is the sender-side UPDATE — read_at flipping when the partner
    // opens the thread. Dropping it leaves sent messages unread forever.
    const senderUpdate = channelObj.on.mock.calls[3][2];
    senderUpdate({
      new: makeMessageRow({
        id: 'm1',
        sender_id: 'me',
        receiver_id: 'p1',
        read_at: '2026-07-04T12:00:00.000Z',
      }),
    });

    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ readAt: '2026-07-04T12:00:00.000Z' }),
    );
  });

  it('maps an INSERT payload to a domain Message and calls onInsert', () => {
    const channelObj = makeChannelObj();
    mockChannel.mockReturnValue(channelObj);
    const onInsert = jest.fn();
    const onUpdate = jest.fn();

    MessageRepository.subscribeToMessages('me', { onInsert, onUpdate });

    const insertCallback = channelObj.on.mock.calls[0][2];
    const row = makeMessageRow({
      id: 'm-new',
      listing_id: 'lst1',
      sender_id: 'p1',
      receiver_id: 'me',
      body: 'Is this still available?',
      read_at: null,
    });

    insertCallback({ new: row });

    expect(onInsert).toHaveBeenCalledWith({
      id: 'm-new',
      listingId: 'lst1',
      senderId: 'p1',
      receiverId: 'me',
      body: 'Is this still available?',
      createdAt: row.created_at,
      readAt: null,
    });
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('maps an UPDATE payload with a read_at to a domain Message and calls onUpdate', () => {
    const channelObj = makeChannelObj();
    mockChannel.mockReturnValue(channelObj);
    const onInsert = jest.fn();
    const onUpdate = jest.fn();

    MessageRepository.subscribeToMessages('me', { onInsert, onUpdate });

    // calls[2] is the receiver-side UPDATE binding (calls[1] is now a
    // sender-side INSERT).
    const updateCallback = channelObj.on.mock.calls[2][2];
    const row = makeMessageRow({
      id: 'm1',
      listing_id: 'lst1',
      sender_id: 'me',
      receiver_id: 'p1',
      body: 'Hello',
      read_at: '2026-07-04T12:00:00.000Z',
    });

    updateCallback({ new: row });

    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ readAt: '2026-07-04T12:00:00.000Z' }),
    );
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('returns an unsubscribe function that calls removeChannel with the channel', () => {
    const channelObj = makeChannelObj();
    mockChannel.mockReturnValue(channelObj);

    const unsubscribe = MessageRepository.subscribeToMessages('me', {
      onInsert: jest.fn(),
      onUpdate: jest.fn(),
    });
    unsubscribe();

    expect(mockRemoveChannel).toHaveBeenCalledWith(channelObj);
  });

  it('uses a distinct channel topic on each subscribe so a re-subscribe never reuses a still-joined channel', () => {
    mockChannel.mockImplementation(() => makeChannelObj());

    MessageRepository.subscribeToMessages('me', { onInsert: jest.fn(), onUpdate: jest.fn() });
    MessageRepository.subscribeToMessages('me', { onInsert: jest.fn(), onUpdate: jest.fn() });

    const firstTopic = mockChannel.mock.calls[0][0];
    const secondTopic = mockChannel.mock.calls[1][0];
    expect(firstTopic).not.toEqual(secondTopic);
  });
});
