// The identifiers a push carries. The app validates them before any lookup.
//
// The push-dispatch worker (supabase/functions/push-dispatch/dispatch.ts) is
// the producer; keep the two in step. The visible copy is generic ("New
// message") so nothing about the conversation reaches a lock screen; this
// payload carries just enough for the app, once open and signed in, to look the
// message up under RLS and route to it:
//
//   { v: 1, type: 'message', message_id: <uuid>, recipient_id: <uuid> }
//
// recipient_id is what lets the app refuse a push meant for a different
// account than the one signed in on this device (a stale registration, or two
// people sharing a phone). Anything that does not match exactly is ignored —
// a notification payload is input from outside the app.

export const PUSH_PAYLOAD_VERSION = 1

export type MessagePushPayload = {
  type: 'message'
  messageId: string
  recipientId: string
}

export type ListingPushPayload = {
  type: 'listing'
  notificationId: string
  recipientId: string
}

export type PushPayload = MessagePushPayload | ListingPushPayload

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

export function parsePushPayload(data: unknown): PushPayload | null {
  let value = data
  // Some Android delivery paths hand the data over as a JSON string.
  if (typeof value === 'string') {
    if (value.length > 4096) return null
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null

  const record = value as Record<string, unknown>
  if (record.v !== PUSH_PAYLOAD_VERSION) return null
  if (!isUuid(record.recipient_id)) return null
  const recipientId = record.recipient_id.toLowerCase()
  if (record.type === 'message' && isUuid(record.message_id)) {
    return { type: 'message', messageId: record.message_id.toLowerCase(), recipientId }
  }
  if (record.type === 'listing' && isUuid(record.notification_id)) {
    return { type: 'listing', notificationId: record.notification_id.toLowerCase(), recipientId }
  }
  return null
}
