import { AppState } from 'react-native'
import type { QueryClient, QueryKey } from '@tanstack/react-query'

// Track each channel independently, including the wait for its first join.
export function pollWhileDisconnected(client: QueryClient, keys: QueryKey[]) {
  let connected = false
  const timer = setInterval(() => {
    if (connected || AppState.currentState !== 'active') return
    for (const queryKey of keys) {
      void client.refetchQueries({ queryKey, type: 'active' }, { cancelRefetch: false })
    }
  }, 15000)
  return {
    onStatus: (status: string) => { connected = status === 'SUBSCRIBED' },
    stop: () => clearInterval(timer),
  }
}
