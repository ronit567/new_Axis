import { supabase } from '../lib/supabase'
import { isMissingSchemaError } from '../lib/schemaLag'
import { CONTACT_COLUMNS, LISTING_SUMMARY_COLUMNS, toContact, type ContactRow, type ListingSummaryRow } from './mappers'
import type { Contact } from '../types'

// Everything push-related that talks to Supabase (0056). The device token and
// the outbox are never readable from here: registration and revocation are
// RPCs that take the owner from the session, and the only table the client
// can read is its own preference row.

export type PushRegistration = {
  installationId: string
  generation: number
  capability: string
}

export type RegisterInstallationInput = {
  token: string
  platform: 'ios' | 'android'
  // The current registration, when refreshing it. Proving the capability keeps
  // the generation (and so this device's queued pushes); omitting it starts a
  // new generation.
  installationId?: string
  capability?: string
}

// Where tapping a message push should land: the exact Chat thread, i.e. the
// (listing, partner) pair (0051), including the listing-less thread (null).
export type MessagePushTarget = {
  listingId: string | null
  partnerId: string
  partner: Contact
  listingTitle?: string
  listingPrice?: number
}

export const PushRepository = {
  async registerInstallation(input: RegisterInstallationInput): Promise<PushRegistration> {
    const { data, error } = await supabase.rpc('register_push_installation', {
      p_expo_push_token: input.token,
      p_platform: input.platform,
      p_installation_id: input.installationId ?? null,
      p_capability: input.capability ?? null,
    })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : null
    if (!row) throw new Error('push: registration returned no row')
    return {
      installationId: row.installation_id,
      generation: Number(row.installation_generation),
      capability: row.capability,
    }
  },

  async confirmInstallation(input: PushRegistration): Promise<boolean> {
    const args = {
      p_installation_id: input.installationId,
      p_generation: input.generation,
      p_capability: input.capability,
    }
    for (const version of ['confirm_push_installation_v3', 'confirm_push_installation_v2'] as const) {
      const result = await supabase.rpc(version, args)
      if (!result.error) return result.data === true
      if (!isMissingSchemaError(result.error)) throw result.error
    }

    const legacy = await supabase.rpc('confirm_push_installation', args)
    if (legacy.error) throw legacy.error
    return legacy.data === true
  },

  // Works signed out (granted to anon): the capability is the authorisation.
  // False means this generation no longer exists and is also terminal.
  async revokeInstallation(input: PushRegistration): Promise<boolean> {
    const { data, error } = await supabase.rpc('revoke_push_installation', {
      p_installation_id: input.installationId,
      p_generation: input.generation,
      p_capability: input.capability,
    })
    if (error) throw error
    return data === true
  },

  // No row means the default: on.
  async getMessagePushEnabled(userId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from('push_preferences')
      .select('message_push_enabled')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw error
    return data?.message_push_enabled ?? true
  },

  async setMessagePushEnabled(enabled: boolean): Promise<boolean> {
    const { data, error } = await supabase.rpc('set_message_push_enabled', {
      p_enabled: enabled,
    })
    if (error) throw error
    return data === true
  },

  async getSavedListingPushEnabled(userId: string): Promise<boolean | null> {
    const { data, error } = await supabase
      .from('push_preferences')
      .select('saved_listing_push_enabled')
      .eq('user_id', userId)
      .maybeSingle()
    if (error && (isMissingSchemaError(error) || error.code === '42703' || error.code === 'PGRST204')) return null
    if (error) throw error
    return data?.saved_listing_push_enabled ?? false
  },

  async setSavedListingPushEnabled(enabled: boolean): Promise<boolean> {
    const { data, error } = await supabase.rpc('set_saved_listing_push_enabled', { p_enabled: enabled })
    if (error) throw error
    return data === true
  },

  async resolveListingTarget(notificationId: string, userId: string): Promise<string | null> {
    const { data: notification, error } = await supabase
      .from('notifications')
      .select('listing_id')
      .eq('id', notificationId)
      .eq('user_id', userId)
      .in('type', ['listing_edited', 'search_match'])
      .maybeSingle()
    if (error) throw error
    if (!notification?.listing_id) return null

    const { data: listing, error: listingError } = await supabase
      .from('listings')
      .select('id')
      .eq('id', notification.listing_id)
      .eq('status', 'active')
      .maybeSingle()
    if (listingError) throw listingError
    return listing?.id ?? null
  },

  async acknowledgeListingNotification(notificationId: string, userId: string): Promise<void> {
    const { error } = await supabase
      .from('notifications')
      .update({ read: true, read_at: new Date().toISOString() })
      .eq('id', notificationId)
      .eq('user_id', userId)
      .in('type', ['listing_edited', 'search_match'])
      .eq('read', false)
    if (error) throw error
  },

  // Resolves a tapped push to its thread, under the reader's own RLS:
  //   * messages_select_participant means a message that is not ours (or no
  //     longer exists) reads as nothing;
  //   * profiles RLS hides a profile across a block in either direction, so a
  //     blocked partner reads as nothing too.
  // Either way the caller gets null and falls back to the Notifications list.
  // A listing the reader can no longer see still routes to the thread (the
  // listing id is half its identity), just without the banner details.
  async resolveMessageTarget(messageId: string, userId: string): Promise<MessagePushTarget | null> {
    const { data: message, error } = await supabase
      .from('messages')
      .select('id, sender_id, receiver_id, listing_id')
      .eq('id', messageId)
      .maybeSingle()
    if (error) throw error
    if (!message || message.receiver_id !== userId) return null

    const [partnerResult, listingResult] = await Promise.all([
      supabase.from('profiles').select(CONTACT_COLUMNS).eq('id', message.sender_id).maybeSingle(),
      message.listing_id
        ? supabase
            .from('listings')
            .select(LISTING_SUMMARY_COLUMNS)
            .eq('id', message.listing_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ])
    if (partnerResult.error) throw partnerResult.error
    const partner = partnerResult.data as ContactRow | null
    if (!partner) return null

    // Banner details are optional; a failed listing read must not lose the tap.
    const listing = listingResult.error ? null : (listingResult.data as ListingSummaryRow | null)

    return {
      listingId: message.listing_id,
      partnerId: message.sender_id,
      partner: toContact(partner),
      listingTitle: listing?.title ?? undefined,
      listingPrice: listing?.price ?? undefined,
    }
  },
}
