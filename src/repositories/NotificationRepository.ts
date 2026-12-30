import { supabase } from '../lib/supabase'
import { resubscribeDetector } from './realtimeStatus'
import {
  CONTACT_COLUMNS,
  LISTING_SUMMARY_COLUMNS,
  toNotification,
  type ContactRow,
  type ListingSummaryRow,
} from './mappers'
import type { Notification } from '../types'
import type { NotificationRow } from '../types/database'

export type NotificationEventHandlers = {
  onInsert: (row: NotificationRow) => void
  onUpdate: (row: NotificationRow) => void
  // The channel re-joined after a drop: events may have been missed.
  onStatus?: (status: string) => void
  onResubscribed?: () => void
}

// Monotonic per-session suffix for realtime channel topics — see the identical
// rationale in MessageRepository: supabase.channel() reuses a still-registered
// channel of the same topic, and removeChannel() only detaches it after an
// async round-trip, so re-subscribing on a remount before that lands would call
// `.on('postgres_changes', …)` on the already-joined channel and throw
// "cannot add postgres_changes callbacks … after subscribe()". A unique topic
// per subscription forces a fresh channel every time.
let channelSeq = 0

export const NotificationRepository = {
  // Newest-first, capped at `limit`. Batch-joins actor profiles and listings
  // (same manual-join shape as MessageRepository.getConversations) rather than
  // a PostgREST embed, so the mapper stays DB-shape agnostic.
  async list(userId: string, limit = 30): Promise<Notification[]> {
    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw error
    const rows = (data ?? []) as NotificationRow[]
    if (rows.length === 0) return []

    const actorIds = [
      ...new Set(
        rows.map((row) => row.actor_id).filter((id): id is string => id !== null),
      ),
    ]
    const listingIds = [
      ...new Set(
        rows.map((row) => row.listing_id).filter((id): id is string => id !== null),
      ),
    ]

    const [actorsResult, listingsResult] = await Promise.all([
      // Both branches guard against an empty id set: `.in('id', [])` is a
      // malformed PostgREST filter, not an empty result. actorIds is empty when
      // every notification is actorless (e.g. the dev test-notification rows),
      // which otherwise 400s the whole list fetch.
      actorIds.length > 0
        ? supabase.from('profiles').select(CONTACT_COLUMNS).in('id', actorIds)
        : Promise.resolve({ data: [] as ContactRow[], error: null }),
      listingIds.length > 0
        ? supabase.from('listings').select(LISTING_SUMMARY_COLUMNS).in('id', listingIds)
        : Promise.resolve({ data: [] as ListingSummaryRow[], error: null }),
    ])
    if (actorsResult.error) throw actorsResult.error
    if (listingsResult.error) throw listingsResult.error

    const actorById = new Map(
      ((actorsResult.data ?? []) as ContactRow[]).map((p) => [p.id, p]),
    )
    const listingById = new Map(
      ((listingsResult.data ?? []) as ListingSummaryRow[]).map((l) => [l.id, l]),
    )

    // A missing actor profile means they're RLS-hidden (blocked in either
    // direction) — drop the notification, same convention as
    // MessageRepository.getConversations dropping a thread whose partner
    // profile is missing.
    return rows.reduce<Notification[]>((acc, row) => {
      const actor = row.actor_id ? actorById.get(row.actor_id) : undefined
      if (row.actor_id && !actor) return acc
      acc.push(
        toNotification({
          row,
          actor: actor ?? null,
          listing: row.listing_id ? listingById.get(row.listing_id) ?? null : null,
        }),
      )
      return acc
    }, [])
  },

  async unreadCount(userId: string): Promise<number> {
    const { count, error } = await supabase
      .from('notifications')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('read', false)
    if (error) throw error
    return count ?? 0
  },

  async markThreadRead(userId: string, partnerId: string, listingId: string | null, through: string) {
    const query = supabase.from('notifications')
      .update({ read: true, read_at: new Date().toISOString() })
      .eq('user_id', userId).eq('actor_id', partnerId)
      .eq('type', 'message').eq('read', false).lte('created_at', through)
    const { error } = await (listingId === null
      ? query.is('listing_id', null) : query.eq('listing_id', listingId))
    if (error) throw error
  },

  async markRead(id: string): Promise<void> {
    const { error } = await supabase
      .from('notifications')
      .update({ read: true, read_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw error
  },

  async markAllRead(userId: string): Promise<void> {
    const { error } = await supabase
      .from('notifications')
      .update({ read: true, read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('read', false)
    if (error) throw error
  },

  // Realtime: stream INSERTs (new notifications from the 0013 triggers) and
  // UPDATEs (read flips, e.g. from another device). Handlers get the raw row —
  // consumers only invalidate caches, and the domain mapping needs the
  // actor/listing joins that list() does anyway. Filtered to this user's rows
  // (RLS enforces the same bound; the filter keeps the channel from waking on
  // other users' events). Returns the unsubscribe fn.
  subscribe(userId: string, handlers: NotificationEventHandlers): () => void {
    const channel = supabase
      .channel(`notifications-${userId}-${channelSeq++}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => handlers.onInsert(payload.new as NotificationRow),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => handlers.onUpdate(payload.new as NotificationRow),
      )
      .subscribe(resubscribeDetector(handlers.onResubscribed, handlers.onStatus))
    return () => {
      supabase.removeChannel(channel)
    }
  },
}
