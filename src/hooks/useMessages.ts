import { AppState } from 'react-native'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  MessageRepository,
  MESSAGE_PAGE_LIMIT,
  SendMessageInput,
} from '../repositories/MessageRepository'
import { isRetryableError, retryDelayMs } from '../lib/retryPolicy'
import { errorMessage } from '../lib/errors'
import { NotificationRepository } from '../repositories/NotificationRepository'
import { useAuth } from '../context/AuthContext'
import { queryKeys } from './queryKeys'
import {
  applyMessageToInbox,
  compareTime,
  newestFirst,
  cancelInboxRefresh,
  clearUnreadInInbox,
  scheduleInboxRefresh,
} from './inboxPatch'
import { pollWhileDisconnected } from './pollWhileDisconnected'
import { scheduleCatchUp } from './useCatchUp'
import type { Conversation, Message } from '../types'

function mergeMessages(previous: Message[] = [], incoming: Message[]) {
  const byId = new Map(previous.map(m => [m.id, m]))
  for (const m of incoming) {
    const existing = byId.get(m.id)
    const readAt = m.readAt ?? existing?.readAt ?? null
    byId.set(m.id, {
      // Realtime rows have no joins. Keep hydrated interactions without
      // carrying optimistic delivery or failure flags into a confirmed row.
      ...(existing?.reactions !== undefined && { reactions: existing.reactions }),
      ...(existing?.replyPreview !== undefined && { replyPreview: existing.replyPreview }),
      ...m,
      readAt,
    })
  }
  return [...byId.values()].sort((a, b) => compareTime(a.createdAt, b.createdAt) || a.id.localeCompare(b.id))
}

function outbox(userId: string, partnerId: string, listingId: string | null) {
  return ['outbox', userId, partnerId, listingId] as const
}

function removeOutgoing(client: QueryClient, userId: string, input: SendMessageInput) {
  client.setQueryData<Message[]>(outbox(userId, input.receiverId, input.listingId),
    old => old?.filter(m => m.id !== input.id))
}

async function loadInbox(client: QueryClient, userId: string, signal: AbortSignal) {
  const key = queryKeys.conversations(userId)
  const before = client.getQueryData<Conversation[]>(key)
  const rows = await MessageRepository.getConversations(userId, signal)
  const current = client.getQueryData<Conversation[]>(key)
  return rows.map(row => {
    const cached = current?.find(c => c.partnerId === row.partnerId && c.listingId === row.listingId)
    if (!cached) return row
    const order = newestFirst(cached, row)
    return order < 0 || (order === 0 && before && !before.includes(cached)) ? cached : row
  }).sort(newestFirst)
}

// Apply a message to the cached inbox without asking the server, falling back
// to one coalesced rebuild when that is not possible (see inboxPatch).
function applyToInbox(
  queryClient: QueryClient,
  userId: string,
  message: Message,
  countsAsUnread: boolean,
) {
  const key = queryKeys.conversations(userId)
  const patched = applyMessageToInbox(
    queryClient.getQueryData<Conversation[]>(key),
    message,
    userId,
    countsAsUnread,
  )
  if (!patched) {
    scheduleInboxRefresh(queryClient, userId)
    return
  }
  // A rebuild already in flight was issued before this message existed, and
  // would land on top of the patch with an older inbox. Queue another behind it.
  if (queryClient.isFetching({ queryKey: key, exact: true }) > 0) {
    scheduleInboxRefresh(queryClient, userId)
  }
  queryClient.setQueryData<Conversation[]>(key, patched)
  // Stale but not refetched: MainScreen keeps this query mounted all session,
  // so a plain invalidate is an immediate rebuild. Marked stale, it reconciles
  // with the server the next time the Messages tab mounts.
  queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' })
}

export function useConversations() {
  const client = useQueryClient()
  const { user } = useAuth()
  return useQuery<Conversation[]>({
    queryKey: queryKeys.conversations(user?.id ?? ''),
    // The signal matters here more than anywhere: a superseded rebuild that is
    // not aborted still runs all three queries to completion on the server.
    queryFn: ({ signal }) => {
      if (!user) return []
      return loadInbox(client, user.id, signal)
    },
    enabled: !!user,
  })
}

// How many threads have something unread — the Messages tab badge.
//
// Same query as useConversations, narrowed with `select`: a subscriber is only
// re-rendered when the value it selected changes. MainScreen renders the active
// tab inline, so reading the whole array there re-rendered Home (and every card
// on it) on each inbox change, including a relative-time label ticking over.
export function useUnreadConversationCount(): number {
  const client = useQueryClient()
  const { user } = useAuth()
  const { data } = useQuery({
    queryKey: queryKeys.conversations(user?.id ?? ''),
    queryFn: ({ signal }) => {
      if (!user) return []
      return loadInbox(client, user.id, signal)
    },
    enabled: !!user,
    select: (conversations: Conversation[]) =>
      conversations.filter((c) => c.unreadCount > 0).length,
  })
  return data ?? 0
}

// One chat thread: this partner, this listing (0051). `listingId` is half the
// identity, not a filter applied to a per-person thread — passing a different
// one is a different conversation with its own cache entry, its own unread
// count and its own read receipts.
export function useMessages(partnerId: string, listingId: string | null, focused = true) {
  const { user } = useAuth()
  const client = useQueryClient()
  const key = outbox(user?.id ?? '', partnerId, listingId)
  const { data: outgoing } = useQuery<Message[]>({
    queryKey: key,
    queryFn: () => client.getQueryData<Message[]>(key) ?? [],
    initialData: [], enabled: false, gcTime: Infinity,
  })
  const historyKey = queryKeys.messages(user?.id ?? '', partnerId, listingId)
  const history = useQuery<Message[]>({
    queryKey: historyKey,
    queryFn: async ({ signal }) => {
      if (!user) return []
      const { messages, hiddenAt } = await MessageRepository.getMessages(partnerId, user.id, listingId)
      if (signal.aborted) return []
      // History can confirm delivery even when both the send response and
      // realtime echo were lost. Retire those entries and respect remote hides.
      const confirmed = new Map(messages.map(m => [m.id, m]))
      // A later send response skips retired entries, so update the inbox now.
      for (const pending of client.getQueryData<Message[]>(key) ?? []) {
        const sent = confirmed.get(pending.id)
        if (sent?.senderId === user.id) applyToInbox(client, user.id, sent, false)
      }
      client.setQueryData<Message[]>(key, old => old?.filter(m =>
        !confirmed.has(m.id) && (!hiddenAt || compareTime(m.createdAt, hiddenAt) > 0)))
      // Keep realtime deliveries during the fetch, respecting deletes on other devices.
      const cached = client.getQueryData<Message[]>(historyKey)
      const visible = hiddenAt ? cached?.filter(m => compareTime(m.createdAt, hiddenAt) > 0) : cached
      return mergeMessages(visible, messages).slice(-MESSAGE_PAGE_LIMIT)
    },
    enabled: !!user && !!partnerId && focused,
    staleTime: 0,
  })
  const data = useMemo(() => mergeMessages(outgoing, history.data ?? []), [outgoing, history.data])
  const discard = (id: string) => client.setQueryData<Message[]>(key, old => old?.filter(m => m.id !== id))
  return { ...history, data, discard }
}

/**
 * Delete a conversation from this user's inbox.
 *
 * Per-user and reversible by the other person replying — see 0052. Nothing is
 * removed from the messages table, so this never destroys the other
 * participant's copy or a moderator's view of a reported thread.
 */
export function useDeleteConversation() {
  const queryClient = useQueryClient()
  const { user } = useAuth()

  return useMutation({
    mutationKey: ['deleteConversation'],
    mutationFn: ({ partnerId, listingId }: { partnerId: string; listingId: string | null }) => {
      if (!user) throw new Error('Not signed in')
      return MessageRepository.hideConversation(user.id, partnerId, listingId)
    },
    onSuccess: async (_result, { partnerId, listingId }) => {
      if (!user) return
      const inbox = queryKeys.conversations(user.id)
      const filter = { queryKey: inbox, exact: true }
      const refreshing = queryClient.isFetching(filter) > 0
      await queryClient.cancelQueries(filter)
      // Drop the row locally rather than refetching: the inbox is the screen
      // the user is looking at, and a round trip would leave the row sitting
      // there after they confirmed the delete.
      queryClient.setQueryData<Conversation[]>(
        inbox,
        (previous) =>
          (previous ?? []).filter(
            (conversation) =>
              !(
                conversation.partnerId === partnerId &&
                (conversation.listingId ?? null) === listingId
              ),
          ),
      )
      if (refreshing) scheduleInboxRefresh(queryClient, user.id)
      // The thread's own cache is now a view of messages the user has
      // cleared. Removing it means reopening the chat (after a reply brings it
      // back) refetches against the new hide mark instead of rendering the
      // history from cache.
      queryClient.removeQueries({
        queryKey: queryKeys.messages(user.id, partnerId, listingId),
        exact: true,
      })
      queryClient.removeQueries({
        queryKey: outbox(user.id, partnerId, listingId),
        exact: true,
      })
    },
  })
}

export function useSendMessage() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['sendMessage'],
    mutationFn: (input: SendMessageInput) => {
      if (!user) throw new Error('Not signed in')
      return MessageRepository.send(user.id, input)
    },
    onMutate: input => {
      if (!user) return
      const key = outbox(user.id, input.receiverId, input.listingId)
      queryClient.setQueryData<Message[]>(key, (old = []) => {
        const previous = old.find(m => m.id === input.id)
        return mergeMessages(old, [{
          ...input, senderId: user.id, readAt: null, delivery: 'sending',
          createdAt: previous?.createdAt ?? new Date().toISOString(),
        }])
      })
    },
    onError: (error, input) => {
      if (!user) return
      const key = outbox(user.id, input.receiverId, input.listingId)
      queryClient.setQueryData<Message[]>(key, old => old?.map(m =>
        m.id === input.id ? { ...m, delivery: 'failed', failure: errorMessage(error) } : m))
    },
    onSuccess: (sent, input) => {
      if (!user) return
      // A hide or realtime echo may already have retired this send.
      const pending = queryClient.getQueryData<Message[]>(outbox(user.id, input.receiverId, input.listingId))
      if (!pending?.some(m => m.id === input.id)) return
      queryClient.setQueryData<Message[]>(queryKeys.messages(user.id, input.receiverId, input.listingId),
        old => mergeMessages(old, [sent]))
      removeOutgoing(queryClient, user.id, input)
      applyToInbox(queryClient, user.id, sent, false)
    },
  })
}

export function useMessageReactions(partnerId: string, listingId: string | null, focused: boolean) {
  const { user } = useAuth()
  const client = useQueryClient()
  const userId = user?.id

  useEffect(() => {
    if (!focused || !userId) return
    const key = queryKeys.messages(userId, partnerId, listingId)
    const refresh = () => { void client.invalidateQueries({ queryKey: key, exact: true }) }
    return MessageRepository.subscribeToReactions(messageId => {
      if (client.getQueryData<Message[]>(key)?.some(message => message.id === messageId)) refresh()
    }, refresh)
  }, [client, focused, listingId, partnerId, userId])

  return useMutation({
    mutationFn: ({ messageId, emoji }: { messageId: string; emoji: string | null }) =>
      MessageRepository.setReaction(messageId, emoji),
    onSuccess: async (_result, { messageId, emoji }) => {
      if (!userId) return
      const key = queryKeys.messages(userId, partnerId, listingId)
      await client.cancelQueries({ queryKey: key, exact: true })
      client.setQueryData<Message[]>(key, previous => previous?.map(message => message.id === messageId
        ? { ...message, reactions: reactionsWithChoice(message, userId, emoji) }
        : message))
      await client.invalidateQueries({ queryKey: key, exact: true })
    },
  })
}

export function reactionsWithChoice(message: Message, userId: string, emoji: string | null) {
  const reactions = (message.reactions ?? []).filter(reaction => reaction.userId !== userId)
  return emoji === null ? reactions : [...reactions, { userId, emoji }]
}

export function useReadReceipts(
  partnerId: string, listingId: string | null, messages: Message[], focused: boolean,
) {
  const { user } = useAuth()
  const client = useQueryClient()
  const [active, setActive] = useState(AppState.currentState === 'active')
  const settled = useRef(new Set<string>())
  const deferred = useRef(new Set<string>())
  const visible = useRef(false)
  useEffect(() => {
    visible.current = active && focused
    const subscription = AppState.addEventListener('change', state => {
      visible.current = focused && state === 'active'
      setActive(state === 'active')
    })
    return () => { visible.current = false; subscription.remove() }
  }, [active, focused])

  const { mutate, isPending } = useMutation({
    mutationKey: ['markConversationRead'],
    retry: (count, error) => visible.current && count < 3 && isRetryableError(error),
    retryDelay: attempt => retryDelayMs(attempt),
    mutationFn: async (unread: Message[]) => {
      if (!user || !visible.current) return false
      const through = unread[unread.length - 1].createdAt
      await NotificationRepository.markThreadRead(user.id, partnerId, listingId, through).catch(error => {
        if (isRetryableError(error)) throw error
      })
      if (!visible.current) return false
      await MessageRepository.markConversationRead(partnerId, user.id, listingId, unread.map(m => m.id))
      return true
    },
    onError: (error, unread) => {
      // Only temporary failures get a new attempt on the next visit.
      if (isRetryableError(error)) {
        if (visible.current) unread.forEach(m => deferred.current.add(m.id))
      } else {
        unread.forEach(m => settled.current.add(m.id))
      }
    },
    onSuccess: (saved, unread) => {
      if (!user || !saved || !visible.current) return
      const ids = new Set(unread.map(m => m.id))
      ids.forEach(id => settled.current.add(id))
      const readAt = new Date().toISOString()
      client.setQueryData<Message[]>(queryKeys.messages(user?.id ?? '', partnerId, listingId), old =>
        old?.map(m => ids.has(m.id) && !m.readAt ? { ...m, readAt } : m))
      client.setQueryData<Conversation[]>(queryKeys.conversations(user.id), old => {
        const row = old?.find(c => c.partnerId === partnerId && c.listingId === listingId)
        if (row?.lastCreatedAt && compareTime(row.lastCreatedAt, unread[unread.length - 1].createdAt) > 0) {
          scheduleInboxRefresh(client, user.id)
          return old
        }
        return clearUnreadInInbox(old, partnerId, listingId)
      })
      client.invalidateQueries({ queryKey: queryKeys.notifications(user.id) })
      client.invalidateQueries({ queryKey: queryKeys.unreadNotificationCount(user.id) })
    },
  })
  useEffect(() => {
    if (!focused || !active) {
      deferred.current.clear()
      return
    }
    if (!user || isPending) return
    const unread = messages.filter(m => m.receiverId === user.id && !m.readAt &&
      !settled.current.has(m.id) && !deferred.current.has(m.id))
    if (unread.length) mutate(unread)
  }, [user?.id, messages, active, focused, isPending, mutate])
}

export function useComposer(partnerId: string, listingId: string | null) {
  const { user } = useAuth()
  const client = useQueryClient()
  const queryKey = ['composer', user?.id, partnerId, listingId]
  const [text, setText] = useState(() => client.getQueryData<string>(queryKey) ?? '')
  return [text, (value: string) => {
    setText(value)
    client.setQueryDefaults(['composer'], { gcTime: Infinity })
    client.setQueryData(queryKey, value)
  }] as const
}

// Live message stream (AX-501). Mount once inside the signed-in shell
// (MainScreen). INSERTs in both directions (RLS scopes the channel to this
// user's rows) land in their thread cache if that thread has been loaded, and
// refresh the inbox either way — threads not yet cached simply fetch fresh on
// open. UPDATEs carry read_at flips, so an open thread reflects read receipts
// and the inbox unread count follows reads made on another device.
export function useMessagesRealtime() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userId = user?.id

  useEffect(() => {
    if (!userId) return undefined
    // Own sends key the thread by receiver; incoming ones by sender. The
    // message's own listingId is the other half of the key (0051) — a message
    // about a different listing belongs to a different thread cache, not this
    // one.
    const threadKey = (message: Message) =>
      queryKeys.messages(
        userId,
        message.senderId === userId ? message.receiverId : message.senderId,
        message.listingId,
      )
    const poll = pollWhileDisconnected(queryClient, [['messages'], queryKeys.conversations(userId)])
    const unsubscribe = MessageRepository.subscribeToMessages(userId, {
      onStatus: poll.onStatus,
      onInsert: (message) => {
        const key = threadKey(message)
        // Checked before the write below: an event for a message this thread
        // already holds is a repeat, and must not count as unread twice.
        const alreadyKnown =
          queryClient.getQueryData<Message[]>(key)?.some((m) => m.id === message.id) ?? false
        if (queryClient.getQueryState(key)) {
          queryClient.setQueryData<Message[]>(key, old => mergeMessages(old, [message]))
          if (message.replyToId && !queryClient.getQueryData<Message[]>(key)?.some(m => m.id === message.replyToId)) {
            void queryClient.invalidateQueries({ queryKey: key, exact: true })
          }
        }
        if (message.senderId === userId) removeOutgoing(queryClient, userId, message)
        applyToInbox(
          queryClient,
          userId,
          message,
          message.receiverId === userId && message.readAt === null && !alreadyKnown,
        )
      },
      onUpdate: (message) => {
        queryClient.setQueryData<Message[]>(threadKey(message), (old) =>
          old?.map((existing) => existing.id === message.id ? { ...existing, ...message } : existing),
        )
        // The partner reading my messages only changes the "Read" label, done
        // above. A read of a message *I received* can change my unread count —
        // but if we already cleared the count, the echo adds nothing.
        if (message.receiverId !== userId) return
        const inbox = queryClient.getQueryData<Conversation[]>(queryKeys.conversations(userId))
        const thread = inbox?.find(
          (c) => c.partnerId === message.senderId && c.listingId === message.listingId,
        )
        if (thread && thread.unreadCount === 0) return
        scheduleInboxRefresh(queryClient, userId)
      },
      onResubscribed: () => scheduleCatchUp(queryClient, userId),
    })
    return () => {
      poll.stop()
      unsubscribe()
      cancelInboxRefresh()
    }
  }, [userId, queryClient])
}
