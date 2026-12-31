import { supabase } from '../lib/supabase'
import type { ReportReason, ReportTarget } from '../types'

export type CreateReportInput = {
  targetType: ReportTarget
  reason: ReportReason
  targetUserId?: string
  targetListingId?: string
  note?: string
}

export const ReportRepository = {
  // Lands a row in the moderation queue (migration 0011). The server keeps a
  // copy of what is reported and works out for itself who a listing belongs to
  // (0059). A refusal it words for the person arrives as P0001; see
  // reportErrorMessage.
  async create(reporterId: string, input: CreateReportInput): Promise<void> {
    const { error } = await supabase.from('reports').insert({
      reporter_id: reporterId,
      target_type: input.targetType,
      target_user_id: input.targetUserId ?? null,
      target_listing_id: input.targetListingId ?? null,
      reason: input.reason,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    })
    if (error) throw error
  },
}
