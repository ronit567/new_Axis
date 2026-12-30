type Failure = { message?: unknown; code?: unknown; status?: unknown; statusCode?: unknown; name?: unknown }

function fields(error: unknown): Failure {
  return error && typeof error === 'object' ? error : { message: error }
}

const offline = /offline|network request failed|failed to fetch|network connection was lost|internet connection/i

export function errorMessage(error: unknown, fallback = 'Please try again.'): string {
  const { message, code } = fields(error)
  if (typeof message !== 'string' || !message.trim()) return fallback
  if (offline.test(message)) return 'Check your connection and try again.'
  if (code === '23505') return 'This already exists.'
  if (/violates .*constraint|row-level security|permission denied for|invalid input syntax|^\[object Object\]$/i.test(message)) {
    return fallback
  }
  return message
}

export function asError(value: unknown): Error {
  if (value instanceof Error) return value
  const { code, status } = fields(value)
  return Object.assign(new Error(errorMessage(value)), { code, status })
}

export function operationCode(error: unknown): string | null {
  const { message, name, code, status, statusCode } = fields(error)
  const reason = [name, code, message].filter(value => typeof value === 'string').join(' ')
  if (offline.test(reason) || /cancelled|canceled|abort|not signed in|signed out|session_missing|AuthSessionMissing/i.test(reason)) {
    return null
  }
  const value = code || status || statusCode
  if (typeof value === 'number' && value >= 100 && value <= 599) return String(value)
  return typeof value === 'string' && /^(?:[A-Z0-9]{5}|PGRST\d{3}|\d{3}|[a-z]+(?:_[a-z]+)+)$/.test(value)
    ? value : 'unknown'
}
