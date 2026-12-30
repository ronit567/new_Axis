import { AppState } from 'react-native'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  MessageRepository,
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
    const readAt = m.readAt ?? byId.get(m.id)?.readAt ?? null
    byId.set(m.id, { ...m, readAt })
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
  const history = useQuery<Message[]>({
    queryKey: queryKeys.messages(user?.id ?? '', partnerId, listingId),
    queryFn: () => user ? MessageRepository.getMessages(partnerId, user.id, listingId) : [],
    enabled: !!user && !!partnerId && focused,
    staleTime: 0,
    structuralSharing: (previous, incoming) => mergeMessages(previous as Message[], incoming as Message[]),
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
      queryClient.setQueryData<Message[]>(queryKeys.messages(user.id, input.receiverId, input.listingId),
        old => mergeMessages(old, [sent]))
      removeOutgoing(queryClient, user.id, input)
      applyToInbox(queryClient, user.id, sent, false)
    },
  })
}

export function useReadReceipts(
  partnerId: string, listingId: string | null, messages: Message[], focused: boolean,
) {
  const { user } = useAuth()
  const client = useQueryClient()
  const [active, setActive] = useState(AppState.currentState === 'active')
  // Navigation can replace the conversation without remounting the screen.
  const thread = useMemo(() => ({ userId: user?.id, partnerId, listingId }), [user?.id, partnerId, listingId])
  const settled = useMemo(() => new Set<string>(), [thread])
  const deferred = useMemo(() => new Set<string>(), [thread])
  const visible = useRef<typeof thread | null>(null)
  useEffect(() => {
    visible.current = active && focused ? thread : null
    const subscription = AppState.addEventListener('change', state => {
      visible.current = focused && state === 'active' ? thread : null
      setActive(state === 'active')
    })
    return () => { visible.current = null; subscription.remove() }
  }, [active, focused, thread])

  const retries = {
    retry: (count: number, error: unknown) => visible.current === thread && count < 3 && isRetryableError(error),
    retryDelay: (attempt: number) => retryDelayMs(attempt),
  }
  const notification = useMutation({
    mutationKey: ['markThreadRead', thread],
    ...retries,
    mutationFn: async ({ thread: target, through }: { thread: typeof thread; through: string }) => {
      if (!target.userId || visible.current !== target) return false
      await NotificationRepository.markThreadRead(target.userId, target.partnerId, target.listingId, through)
      return true
    },
    onSuccess: saved => {
      if (!user || !saved || visible.current !== thread) return
      client.invalidateQueries({ queryKey: queryKeys.notifications(user.id) })
      client.invalidateQueries({ queryKey: queryKeys.unreadNotificationCount(user.id) })
    },
  })
  const previous = notification.variables?.thread === thread ? notification.variables : undefined
  // The message may already be read by the next visit.
  useEffect(() => {
    if (focused && active && previous && !notification.isPending &&
        (notification.data === false || isRetryableError(notification.error))) {
      notification.mutate(previous)
    }
  }, [focused, active, thread])

  const { mutate, isPending } = useMutation({
    mutationKey: ['markConversationRead', thread],
    ...retries,
    mutationFn: async (unread: Message[]) => {
      if (!user || visible.current !== thread) return false
      await MessageRepository.markConversationRead(partnerId, user.id, listingId, unread.map(m => m.id))
      return true
    },
    onError: (error, unread) => {
      // Only temporary failures get a new attempt on the next visit.
      if (isRetryableError(error)) {
        if (visible.current === thread) unread.forEach(m => deferred.add(m.id))
      } else {
        unread.forEach(m => settled.add(m.id))
      }
    },
    onSuccess: (saved, unread) => {
      if (!user || !saved || visible.current !== thread) return
      const ids = new Set(unread.map(m => m.id))
      ids.forEach(id => settled.add(id))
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
    },
  })
  useEffect(() => {
    if (!focused || !active) {
      deferred.clear()
      return
    }
    if (!user || isPending) return
    const unread = messages.filter(m => m.receiverId === user.id && !m.readAt &&
      !settled.has(m.id) && !deferred.has(m.id))
    if (!unread.length) return
    const through = unread[unread.length - 1].createdAt
    if (through !== previous?.through) notification.mutate({ thread, through })
    mutate(unread)
  }, [thread, messages, active, focused, isPending, mutate])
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
          old?.map((existing) => (existing.id === message.id ? message : existing)),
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
