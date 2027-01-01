import React from 'react'
import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { operationCode } from '../lib/errors'
import { captureOperationFailure } from '../lib/sentry'
import { clearDeviceSession, supabase } from '../lib/supabase'
import { detachPushForSignOut } from '../lib/push/lifecycle'
import { clearAvatarUrlCache } from '../lib/avatarUrls'
import { isRetryableError, MAX_QUERY_RETRIES, retryDelayMs } from '../lib/retryPolicy'

const PUSH_DETACH_TIMEOUT_MS = 2500

function isUnauthorized(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const status = (error as { status?: number }).status
  const code = (error as { code?: string }).code
  return status === 401 || code === '401' || code === 'PGRST301'
}

let viewer: string | null = null
let signingOut: { client: QueryClient; promise: Promise<void> } | undefined

// A late mutation can still run its callbacks after clear(). Give the next
// account a different client so those writes never reach its observers.
export function setViewer(id: string | null) {
  if (id === viewer) return
  viewer = id
  queryClient.clear()
  clearAvatarUrlCache()
  queryClient = makeClient()
}

async function endSession() {
  const client = queryClient
  try {
    await detachPushForSignOut(PUSH_DETACH_TIMEOUT_MS)
    // A different account can take over while an offline detach times out.
    if (client !== queryClient) return
    const result = await supabase.auth.signOut().catch(error => ({ error }))
    if (result.error && client === queryClient) await clearDeviceSession()
  } finally {
    if (client === queryClient) {
      client.clear()
      clearAvatarUrlCache()
    }
  }
}

export function signOut(expectedViewer?: string): Promise<void> {
  if (expectedViewer !== undefined && viewer !== expectedViewer) return Promise.resolve()
  const client = queryClient
  if (signingOut?.client === client) return signingOut.promise
  const promise = endSession().finally(() => {
    if (signingOut?.client === client) signingOut = undefined
  })
  signingOut = { client, promise }
  return promise
}

function handleFailure(client: QueryClient, error: unknown, key?: readonly unknown[]) {
  if (client !== queryClient) return
  if (isUnauthorized(error)) {
    if (viewer) void signOut().catch(() => undefined)
    return
  }
  const code = operationCode(error)
  const operation = key?.[0]
  if (code && typeof operation === 'string' && /^[a-zA-Z]+$/.test(operation)) {
    captureOperationFailure(operation, code)
  }
}

function makeClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (error, query) => handleFailure(client, error, query.queryKey) }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => handleFailure(client, error, mutation.options.mutationKey),
    }),
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 2,
        gcTime: 1000 * 60 * 10,
        // Don't waste retries on an expired token — fail fast so the 401 handler
        // signs the user out immediately instead of after seconds of backoff. For
        // everything else see retryPolicy: only errors that might not recur are
        // retried, once, with jitter.
        retry: (failureCount, error) =>
          !isUnauthorized(error) && isRetryableError(error) && failureCount < MAX_QUERY_RETRIES,
        retryDelay: (attempt) => retryDelayMs(attempt),
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
      },
    },
  })

  return client
}

export let queryClient = makeClient()

export default function QueryProvider({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}
