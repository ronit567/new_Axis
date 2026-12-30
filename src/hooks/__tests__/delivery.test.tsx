import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { scheduleInboxRefresh } from '../inboxPatch';
import { queryKeys } from '../queryKeys';
import { useConversations, useDeleteConversation, useComposer, useMessages, useMessagesRealtime, useSendMessage, useReadReceipts } from '../useMessages';
import { MessageRepository, type MessageEventHandlers } from '../../repositories/MessageRepository';
import type { Message } from '../../types';

jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../repositories/MessageRepository', () => ({
  MessageRepository: { getConversations: jest.fn(), hideConversation: jest.fn(), getMessages: jest.fn(), send: jest.fn(), subscribeToMessages: jest.fn(), markConversationRead: jest.fn() },
}));

function row(id: string): Message {
  return { id, body: id, listingId: null, senderId: 'me', receiverId: 'p', readAt: null, createdAt: '2026-07-01T10:00:00Z' };
}
let client: QueryClient;
let handlers: MessageEventHandlers;
const wrapper = ({ children }: { children: ReactNode }) =>
  <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity } } });
  (MessageRepository.subscribeToMessages as jest.Mock).mockImplementation((_user, callbacks) => {
    handlers = callbacks;
    return jest.fn();
  });
});
afterEach(() => { client.clear(); jest.restoreAllMocks(); jest.useRealTimers(); });

it('retains a failed send alongside a successful one and late history across remounts', async () => {
  let reject!: (reason: unknown) => void;
  let finish!: (rows: Message[]) => void;
  (MessageRepository.getMessages as jest.Mock).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  (MessageRepository.send as jest.Mock)
    .mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }))
    .mockResolvedValueOnce(row('b'));
  const useThread = () => ({ thread: useMessages('p', null), send: useSendMessage() });
  const view = renderHook(useThread, { wrapper });
  await act(async () => {
    const first = view.result.current.send.mutateAsync(row('a')).catch(() => {});
    await view.result.current.send.mutateAsync(row('b'));
    reject({ code: 'P0001', message: 'Try again later.' });
    await first;
    finish([row('history')]);
  });
  view.unmount();
  const { result } = renderHook(useThread, { wrapper });
  await waitFor(() => expect(result.current.thread.data?.map(m => m.id).sort()).toEqual(['a', 'b', 'history']));
  expect(result.current.thread.data?.find(m => m.id === 'a')).toMatchObject({ delivery: 'failed', failure: 'Try again later.' });
  act(() => result.current.thread.discard('a'));
  await waitFor(() => expect(result.current.thread.data?.map(m => m.id)).toEqual(['b', 'history']));
});

it('merges realtime rows into a late first read in timestamp and id order', async () => {
  let finish!: (rows: Message[]) => void;
  (MessageRepository.getMessages as jest.Mock).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const { result } = renderHook(() => {
    useMessagesRealtime();
    return useMessages('p', null);
  }, { wrapper });
  await act(async () => {
    handlers.onInsert(row('c'));
    handlers.onInsert(row('b'));
    handlers.onUpdate({ ...row('b'), readAt: 'read' });
    finish([row('b'), row('a')]);
  });
  await waitFor(() => expect(result.current.data?.map(m => m.id)).toEqual(['a', 'b', 'c']));
  expect(result.current.data?.[1].readAt).toBe('read');
});

it('polls only during a foreground gap, including before the first join', () => {
  jest.useFakeTimers();
  const active = AppState.currentState;
  AppState.currentState = 'active';
  const refresh = jest.spyOn(client, 'refetchQueries').mockResolvedValue();
  const view = renderHook(useMessagesRealtime, { wrapper });
  act(() => jest.advanceTimersByTime(30000));
  expect(refresh.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(expect.arrayContaining([['messages'], ['conversations', 'me']]));
  refresh.mockClear();
  handlers.onStatus?.('SUBSCRIBED');
  act(() => jest.advanceTimersByTime(30000));
  expect(refresh).not.toHaveBeenCalled();
  handlers.onStatus?.('CLOSED');
  AppState.currentState = 'background';
  act(() => jest.advanceTimersByTime(30000));
  expect(refresh).not.toHaveBeenCalled();
  AppState.currentState = 'active';
  act(() => jest.advanceTimersByTime(30000));
  expect(refresh).toHaveBeenCalled();
  AppState.currentState = active;
  view.unmount();
});

import { useNotificationsRealtime } from '../useNotifications';
import { NotificationRepository } from '../../repositories/NotificationRepository';

it('only acknowledges loaded messages and alerts in an active focused chat', async () => {
  const active = AppState.currentState;
  AppState.currentState = 'background';
  const mark = jest.spyOn(NotificationRepository, 'markThreadRead').mockResolvedValue();
  const received = { ...row('seen'), senderId: 'p', receiverId: 'me' };
  const messages = [received, row('sent')];
  const { rerender, unmount } = renderHook((focused: boolean) =>
    useReadReceipts('p', null, messages, focused), { wrapper, initialProps: true });
  expect(mark).not.toHaveBeenCalled();
  rerender(false);
  unmount();
  AppState.currentState = 'active';
  const next = renderHook((focused: boolean) =>
    useReadReceipts('p', null, messages, focused), { wrapper, initialProps: false });
  expect(mark).not.toHaveBeenCalled();
  next.rerender(true);
  await waitFor(() => expect(MessageRepository.markConversationRead).toHaveBeenCalledWith('p', 'me', null, ['seen']));
  expect(mark).toHaveBeenCalledWith('me', 'p', null, received.createdAt);
  next.unmount();
  AppState.currentState = active;
});

it('keeps an unsent draft separate from other threads', () => {
  const view = renderHook(() => useComposer('p', null), { wrapper });
  act(() => view.result.current[1]('unfinished'));
  view.unmount();
  expect(renderHook(() => useComposer('p', 'listing'), { wrapper }).result.current[0]).toBe('');
  expect(renderHook(() => useComposer('p', null), { wrapper }).result.current[0]).toBe('unfinished');
});

it.each([
  [{ code: '42501' }, 1],
  [{ status: 503 }, 4],
] as const)('bounds receipt attempts after %p', async (failure, expected) => {
  jest.useFakeTimers();
  const active = AppState.currentState;
  AppState.currentState = 'active';
  const mark = jest.spyOn(NotificationRepository, 'markThreadRead').mockImplementation(
    () => new Promise((_, reject) => setTimeout(() => reject(failure), 1500)),
  );
  const messages = [{ ...row('a'), senderId: 'p', receiverId: 'me' }];
  const view = renderHook(() => useReadReceipts('p', null, messages, true), { wrapper });
  for (let i = 0; i < 60; i++) {
    await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
  }
  view.unmount();
  AppState.currentState = active;
  expect(mark).toHaveBeenCalledTimes(expected);
});

it('polls the bell and notification list only while active without a notification channel', () => {
  jest.useFakeTimers();
  const active = AppState.currentState;
  AppState.currentState = 'active';
  const refresh = jest.spyOn(client, 'refetchQueries').mockResolvedValue();
  const subscribe = jest.spyOn(NotificationRepository, 'subscribe').mockReturnValue(jest.fn());
  const view = renderHook(() => useNotificationsRealtime(), { wrapper });
  const channel = subscribe.mock.calls[0][1];
  const tick = () => act(() => jest.advanceTimersByTime(15000));
  tick();
  expect(refresh.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
    expect.arrayContaining([['notifications', 'me'], ['unreadNotificationCount', 'me']]),
  );
  refresh.mockClear();
  channel.onStatus?.('SUBSCRIBED');
  tick();
  expect(refresh).not.toHaveBeenCalled();
  channel.onStatus?.('CLOSED');
  AppState.currentState = 'background';
  tick();
  expect(refresh).not.toHaveBeenCalled();
  AppState.currentState = 'active';
  tick();
  expect(refresh).toHaveBeenCalledTimes(2);
  view.unmount();
  tick();
  expect(refresh).toHaveBeenCalledTimes(2);
  AppState.currentState = active;
});

it.each([
  ['foreground', true], ['focus', true], ['foreground', false], ['focus', false],
] as const)('reconsiders receipts on %s only for temporary errors (temporary %p)', async (event, temporary) => {
  jest.useFakeTimers();
  const before = AppState.currentState;
  AppState.currentState = 'active';
  let emit!: (state: 'active' | 'background') => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    emit = listener as typeof emit;
    return { remove: jest.fn() };
  });
  const failure = temporary ? new Error('Network request failed') : { code: '42501' };
  const mark = jest.spyOn(NotificationRepository, 'markThreadRead').mockRejectedValue(failure);
  const unread = [{ ...row('a'), senderId: 'p', receiverId: 'me' }];
  const view = renderHook((focused: boolean) => useReadReceipts('p', null, unread, focused),
    { wrapper, initialProps: true });
  await act(async () => { await jest.advanceTimersByTimeAsync(60000); });
  expect(mark).toHaveBeenCalledTimes(temporary ? 4 : 1);
  mark.mockResolvedValue(undefined);
  if (event === 'foreground') {
    act(() => emit('background'));
    act(() => emit('active'));
  } else {
    view.rerender(false);
    view.rerender(true);
  }
  await act(async () => { await jest.advanceTimersByTimeAsync(60000); });
  view.unmount();
  AppState.currentState = before;
  expect(mark).toHaveBeenCalledTimes(temporary ? 5 : 1);
});

it.each([false, true])('refreshes a cancelled inbox read after deletion (scheduled %p)', async scheduled => {
  jest.useFakeTimers();
  const key = queryKeys.conversations('me');
  const thread = { partnerId: 'p', listingId: null };
  client.setQueryData(key, [thread]);
  let finish!: () => void;
  const incoming = { partnerId: 'new', listingId: null };
  const load = MessageRepository.getConversations as jest.Mock;
  load.mockReset().mockResolvedValueOnce([thread]).mockImplementationOnce(() =>
    new Promise(resolve => { finish = () => resolve([thread, incoming]); }))
    .mockResolvedValueOnce([incoming]);
  const view = renderHook(() => ({ inbox: useConversations(), remove: useDeleteConversation() }), { wrapper });
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  if (scheduled) {
    scheduleInboxRefresh(client, 'me');
    await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  } else {
    act(() => { void view.result.current.inbox.refetch(); });
  }
  expect(client.isFetching({ queryKey: key })).toBe(1);
  await act(async () => { await view.result.current.remove.mutateAsync(thread); });
  expect(client.getQueryData(key)).toEqual([]);
  await act(async () => { finish(); await jest.advanceTimersByTimeAsync(100); });
  expect(client.getQueryData(key)).toEqual([]);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(client.getQueryData(key)).toEqual([incoming]);
});

it('removes only the hidden thread’s failed messages when deleting it', async () => {
  const failed = [{ ...row('failed'), delivery: 'failed' }];
  const key = ['outbox', 'me', 'p', null];
  const other = ['outbox', 'me', 'p', 'another'];
  client.setQueryData(key, failed);
  client.setQueryData(other, failed);
  const { result } = renderHook(useDeleteConversation, { wrapper });
  await act(async () => { await result.current.mutateAsync({ partnerId: 'p', listingId: null }); });
  expect(client.getQueryData(key)).toBeUndefined();
  expect(client.getQueryData(other)).toEqual(failed);
});

it('keeps failed messages when reading the local outbox again', async () => {
  const key = ['outbox', 'me', 'p', null];
  const failed = [{ ...row('failed'), delivery: 'failed' }];
  client.setQueryData(key, failed);
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  renderHook(() => useMessages('p', null, false), { wrapper });
  const query = client.getQueryCache().find({ queryKey: key })!;
  expect(log.mock.calls.flat().join(' ')).not.toMatch(/No queryFn/);
  await expect(query.fetch()).resolves.toEqual(failed);
});

it('marks the conversation read even when the notification write is refused', async () => {
  const active = AppState.currentState;
  AppState.currentState = 'active';
  const mark = MessageRepository.markConversationRead as jest.Mock;
  mark.mockClear().mockResolvedValue(undefined);
  const notify = jest.spyOn(NotificationRepository, 'markThreadRead').mockRejectedValue({ code: '42501' });
  const incoming = [{ ...row('received'), senderId: 'p', receiverId: 'me' }];
  const key = queryKeys.messages('me', 'p', null);
  client.setQueryData(key, incoming);
  const thread = renderHook(() => useReadReceipts('p', null, incoming, true), { wrapper });
  await act(async () => {});
  thread.unmount();
  AppState.currentState = active;
  expect(notify).toHaveBeenCalledTimes(1);
  expect(mark).toHaveBeenCalledWith('p', 'me', null, ['received']);
  expect(client.getQueryData(key)).toMatchObject([{ readAt: expect.any(String) }]);
});

describe('switching conversations on the same screen', () => {
  const first = { partnerId: 'p', listingId: 'one', focused: true, incoming: 'a' };
  const second = { partnerId: 'q', listingId: 'two', focused: true, incoming: '' };
  const before = AppState.currentState;
  beforeEach(() => {
    AppState.currentState = 'active';
    jest.useFakeTimers();
    (MessageRepository.markConversationRead as jest.Mock).mockReset();
  });
  afterEach(() => { AppState.currentState = before; });

  function useThread({ partnerId, listingId, focused, incoming }: typeof first) {
    const messages = incoming ? [{ ...row(incoming), senderId: partnerId, receiverId: 'me', listingId }] : [];
    useReadReceipts(partnerId, listingId, messages, focused);
  }

  it.each([50, 60000])('keeps notification retries in their original chat after %i ms', async elapsed => {
    const mark = jest.spyOn(NotificationRepository, 'markThreadRead').mockRejectedValue({ status: 503 });
    const view = renderHook(useThread, { wrapper, initialProps: first });
    await act(async () => { await jest.advanceTimersByTimeAsync(elapsed); });
    expect(mark).toHaveBeenCalledTimes(elapsed === 50 ? 1 : 4);
    mark.mockClear().mockResolvedValue(undefined);
    view.rerender({ ...second, focused: false });
    view.rerender(second);
    await act(async () => { await jest.advanceTimersByTimeAsync(60000); });
    expect(mark).not.toHaveBeenCalled();
  });

  it.each([['q', 'one'], ['p', 'two']])('reads equal timestamps independently for %s on %s', async (partnerId, listingId) => {
    const mark = jest.spyOn(NotificationRepository, 'markThreadRead').mockResolvedValue();
    const view = renderHook(useThread, { wrapper, initialProps: first });
    await act(async () => { await jest.advanceTimersByTimeAsync(10); });
    view.rerender({ ...second, partnerId, listingId, incoming: 'b' });
    await act(async () => { await jest.advanceTimersByTimeAsync(10); });
    expect(mark).toHaveBeenCalledWith('me', partnerId, listingId, row('b').createdAt);
    expect(MessageRepository.markConversationRead).toHaveBeenCalledWith(partnerId, 'me', listingId, ['b']);
  });

  it('leaves the next chat unread when a delayed message receipt succeeds', async () => {
    jest.spyOn(NotificationRepository, 'markThreadRead').mockResolvedValue();
    let finish!: () => void;
    (MessageRepository.markConversationRead as jest.Mock).mockReturnValueOnce(
      new Promise<void>(resolve => { finish = resolve; }));
    const key = queryKeys.conversations('me');
    const inbox = [{ partnerId: second.partnerId, listingId: second.listingId, unreadCount: 1 }];
    client.setQueryData(key, inbox);
    const view = renderHook(useThread, { wrapper, initialProps: first });
    await act(async () => { await jest.advanceTimersByTimeAsync(10); });
    view.rerender(second);
    await act(async () => { finish(); await jest.advanceTimersByTimeAsync(10); });
    expect(client.getQueryData(key)).toEqual(inbox);
  });
});
