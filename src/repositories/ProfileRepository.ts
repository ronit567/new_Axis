import { SellerProfile } from '../types'
import { supabase } from '../lib/supabase'
import type { ProfileRow } from '../types/database'
import { toSellerProfile } from './mappers'

// `verified` isn't accepted here on purpose — it's server-computed from the
// user's real email by a DB trigger (migration 0004), not client input. Both
// insert and update are protected by RLS's `auth.uid() = id` check (0002),
// but that alone doesn't stop a modified client from claiming a trust badge
// it hasn't earned.
export type UpsertProfileInput = {
  name: string
  program: string
  year: number | null
  bio: string
  initials?: string
  location?: string
  avatar_color?: string
  // The avatar's object path in the private `avatars` bucket (0039), as
  // returned by StorageRepository.uploadAvatar — a path, not a URL, because a
  // signed URL expires. Three states, since upsert only writes the keys it is
  // given: omitted leaves the photo unchanged, a path replaces it, and null
  // removes it.
  avatar_url?: string | null
}

// listings/sold stay 0 until AX-111 gives ProfileRepository real listing
// counts to aggregate.
function toProfile(row: ProfileRow): SellerProfile {
  return toSellerProfile(row, { listings: 0, sold: 0, replyTime: row.reply_time ?? '' })
}

export const ProfileRepository = {
  async getById(userId: string): Promise<SellerProfile | null> {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle()
    if (error) throw error
    return data ? toProfile(data) : null
  },
  async getCurrent(): Promise<SellerProfile | null> {
    const { data } = await supabase.auth.getSession()
    const userId = data.session?.user.id
    if (!userId) return null
    return ProfileRepository.getById(userId)
  },
  async upsert(userId: string, input: UpsertProfileInput): Promise<SellerProfile> {
    const { data, error } = await supabase
      .from('profiles')
      .upsert({ id: userId, ...input }, { onConflict: 'id' })
      .select('*')
      .single()
    if (error) throw error
    return toProfile(data)
  },
  // Deletes the caller's auth.users row via the account-bound RPC
  // (migration 0054) — see that migration for the cascade this triggers.
  // Irreversible; there is no undo path once this resolves.
  async deleteAccount(expectedUserId: string): Promise<void> {
    const { error } = await supabase.rpc('delete_current_account', { expected_user_id: expectedUserId })
    if (error) throw error
  },
}
