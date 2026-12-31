import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { NotificationRepository } from '../repositories/NotificationRepository'
import { useAuth } from '../context/AuthContext'
import { queryKeys } from './queryKeys'
import { cancelScheduledInvalidate, scheduleInvalidate } from './coalescedInvalidate'
import { pollWhileDisconnected } from './pollWhileDisconnected'
import { scheduleCatchUp } from './useCatchUp'
import { Notification } from '../types'
import type { NotificationRow } from '../types/database'

export function useNotifications() {
  const { user } = useAuth()
  return useQuery({
    queryKey: queryKeys.notifications(user?.id ?? ''),
    queryFn: () => {
      if (!user) return []
      return NotificationRepository.list(user.id)
    },
    enabled: !!user,
    // Search alerts are REST-only for clients that support the new feed type.
    refetchOnMount: 'always',
    refetchInterval: 60_000,
  })
}

export function useUnreadNotificationCount() {
  const { user } = useAuth()
  return useQuery({
    queryKey: queryKeys.unreadNotificationCount(user?.id ?? ''),
    queryFn: () => {
      if (!user) return 0
      return NotificationRepository.unreadCount(user.id)
    },
    enabled: !!user,
    // refetchOnWindowFocus is globally off (QueryProvider) — the bell stays
    // fresh via realtime + mutation invalidation (both bypass staleTime), so a
    // short staleTime here just avoids refetching on every remount in between.
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
}

// Live notification stream (AX-601). Mount once inside the signed-in shell
// (MainScreen), like useMessagesRealtime. INSERTs (0013 triggers firing) and
// UPDATEs (read flips from another device) both invalidate the list and the
// bell count — the refetch redoes the actor/listing joins, so no cache
// patching from the raw row.
//
// `onNotify` (optional) fires on each new INSERT so a caller can surface the
// event in the foreground (e.g. the in-app banner) — the silent cache refresh
// alone never "pops up" anything. Held in a ref so passing an inline callback
// doesn't re-subscribe (which would churn the realtime channel) every render.
export function useNotificationsRealtime(onNotify?: (row: NotificationRow) => void) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userId = user?.id

  const onNotifyRef = useRef(onNotify)
  useEffect(() => {
    onNotifyRef.current = onNotify
  })

  useEffect(() => {
    if (!userId) return undefined
    const listKey = queryKeys.notifications(userId)
    const burst = `notifications:${userId}`
    // Coalesced: ten people saving a listing at once, or one UPDATE echoing
    // back as a row per notification, is one refresh rather than one each.
    const refresh = () =>
      scheduleInvalidate(queryClient, burst, [
        listKey,
        queryKeys.unreadNotificationCount(userId),
      ])
    const poll = pollWhileDisconnected(queryClient, [listKey, queryKeys.unreadNotificationCount(userId)])
    const unsubscribe = NotificationRepository.subscribe(userId, {
      onStatus: poll.onStatus,
      onInsert: (row) => {
        refresh()
        onNotifyRef.current?.(row)
      },
      // Local reads already appear in the cache. A listing edit may also
      // change the notification text while leaving its read state alone.
      onUpdate: (row) => {
        const cached = queryClient
          .getQueryData<Notification[]>(listKey)
          ?.find((n) => n.id === row.id)
        if (cached && cached.read === row.read && row.type !== 'listing_edited') return
        refresh()
      },
      onResubscribed: () => scheduleCatchUp(queryClient, userId),
    })
    return () => {
      poll.stop()
      unsubscribe()
      cancelScheduledInvalidate(burst)
    }
  }, [userId, queryClient])
}

// Optimistic like useToggleSaved: flip the tapped row to read and decrement
// the bell count immediately, restoring both caches on failure.
export function useMarkNotificationRead() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: ['markNotificationRead'],
    mutationFn: (id: string) => NotificationRepository.markRead(id),
    onMutate: async (id) => {
      if (!user) return undefined
      const listKey = queryKeys.notifications(user.id)
      const countKey = queryKeys.unreadNotificationCount(user.id)

      await Promise.all([
        queryClient.cancelQueries({ queryKey: listKey }),
        queryClient.cancelQueries({ queryKey: countKey }),
      ])

      const previousList = queryClient.getQueryData<Notification[]>(listKey)
      const previousCount = queryClient.getQueryData<number>(countKey)
      const wasUnread = previousList?.find((n) => n.id === id)?.read === false

      queryClient.setQueryData<Notification[]>(listKey, (old = []) =>
        old.map((n) => (n.id === id ? { ...n, read: true } : n)),
      )
      if (wasUnread && previousCount !== undefined && queryClient.getQueryState(countKey)?.status !== 'error') {
        queryClient.setQueryData(countKey, Math.max(0, previousCount - 1))
      }

      return { listKey, countKey, previousList, previousCount }
    },
    // A tap can cancel the initial count or race a read from another device.
    onSuccess: (_data, _id, context) => {
      if (context) void queryClient.invalidateQueries({ queryKey: context.countKey })
    },
    onError: (_err, _id, context) => {
      if (!context) return
      queryClient.setQueryData(context.listKey, context.previousList)
      queryClient.setQueryData(context.countKey, context.previousCount)
      queryClient.invalidateQueries({ queryKey: context.listKey })
      queryClient.invalidateQueries({ queryKey: context.countKey })
    },
  })
}

export function useMarkAllNotificationsRead() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: ['markAllNotificationsRead'],
    mutationFn: () => {
      if (!user) throw new Error('Not signed in')
      return NotificationRepository.markAllRead(user.id)
    },
    onMutate: async () => {
      if (!user) return undefined
      const listKey = queryKeys.notifications(user.id)
      const countKey = queryKeys.unreadNotificationCount(user.id)

      await Promise.all([
        queryClient.cancelQueries({ queryKey: listKey }),
        queryClient.cancelQueries({ queryKey: countKey }),
      ])

      const previousList = queryClient.getQueryData<Notification[]>(listKey)
      const previousCount = queryClient.getQueryData<number>(countKey)

      queryClient.setQueryData<Notification[]>(listKey, (old = []) =>
        old.map((n) => ({ ...n, read: true })),
      )
      queryClient.setQueryData<number>(countKey, 0)

      return { listKey, countKey, previousList, previousCount }
    },
    // As above: exact on success, reconciled with the server only on failure.
    // This used to cost 4 requests here plus 4 more per echoed row.
    onError: (_err, _vars, context) => {
      if (!context) return
      queryClient.setQueryData(context.listKey, context.previousList)
      queryClient.setQueryData(context.countKey, context.previousCount)
      queryClient.invalidateQueries({ queryKey: context.listKey })
      queryClient.invalidateQueries({ queryKey: context.countKey })
    },
  })
}
