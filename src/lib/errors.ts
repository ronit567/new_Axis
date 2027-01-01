type Failure = { message?: unknown; code?: unknown; status?: unknown; statusCode?: unknown; name?: unknown }

function fields(error: unknown): Failure {
  return error && typeof error === 'object' ? error : { message: error }
}

const offline = /offline|network (?:request failed|down|connection was lost)|failed to fetch|fetch failed|internet connection|check your connection|abort|cancel|timed? ?out/i
const reviewRequired = 'listing_edit_requires_review'
const publicCodes = new Set([
  'P0001', '23514', 'invalid_credentials', 'email_not_confirmed', 'email_exists',
  'user_already_exists', 'weak_password', 'same_password', 'otp_expired',
  'over_email_send_rate_limit', 'over_request_rate_limit', 'email_address_invalid',
])

// For copy authored in the app, including the photo index on upload errors.
export class DisplayError extends Error {}

export function errorMessage(error: unknown, fallback = 'Please try again.'): string {
  const { message, name, code } = fields(error)
  if (code === '57014') return fallback
  if (typeof message === 'string' && message.includes(reviewRequired)) {
    return 'These changes could not be saved. Open the listing to check its current details.'
  }
  if (code === 'user_banned') {
    return 'This account is suspended. Email axis.app@outlook.com if you think this is a mistake.'
  }
  if (code === '23503') return message === 'This listing is no longer available.' ? message : fallback
  if (error instanceof DisplayError) return error.message
  if ([message, name, code].some(value => typeof value === 'string' && offline.test(value))) {
    return 'Check your connection and try again.'
  }
  if (typeof message !== 'string' || !message.trim() || typeof code !== 'string' || !publicCodes.has(code)) {
    return fallback
  }
  if (/^\s*\{\s*\}\s*$|<[^>]+>|violates .*constraint|row-level security|permission denied for|invalid input syntax|\[object Object\]/i.test(message)) {
    return fallback
  }
  return message
}

export function asError(value: unknown): Error {
  if (value instanceof Error) return value
  const { code, status, message } = fields(value)
  // The edit flow handles this signal before any copy is shown.
  return Object.assign(new Error(message === reviewRequired ? message : errorMessage(value)), { code, status })
}

export function operationCode(error: unknown): string | null {
  const { message, name, code, status, statusCode } = fields(error)
  if (code === '57014') return code
  const reason = [name, code, message].filter(value => typeof value === 'string').join(' ')
  if (offline.test(reason) || /not signed in|signed out|session_missing|AuthSessionMissing/i.test(reason)) {
    return null
  }
  const value = code || status || statusCode
  if (typeof value === 'number' && value >= 100 && value <= 599) return String(value)
  return typeof value === 'string' && /^(?:[A-Z0-9]{5}|PGRST\d{3}|\d{3}|[a-z]+(?:_[a-z]+)+)$/.test(value)
    ? value : 'unknown'
}
