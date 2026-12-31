import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import { Linking } from 'react-native'
import { StackActions } from '@react-navigation/native'
import { listingIdFromUrl } from '../lib/listingLinks'
import { navigationRef } from '../lib/navigation'
import type { RootStackParamList } from '../types'

type ListingRoute = RootStackParamList['ListingDetail']
type BrowseState = 'loading' | 'welcome' | 'guest' | 'account'

export const ListingContinuation = createContext<(listing: ListingRoute | null) => void>(() => {})

export function useListingNavigation(state: BrowseState, browseAsGuest: () => void) {
  const [linkedListing, setLinkedListing] = useState<string | null>(null)
  const continuation = useRef<ListingRoute | null>(null)
  const rememberListing = useCallback((listing: ListingRoute | null) => {
    continuation.current = listing
  }, [])

  useEffect(() => {
    let disposed = false
    let receivedListing = false
    const receive = (url: string) => {
      const listingId = listingIdFromUrl(url)
      if (!listingId) return
      receivedListing = true
      continuation.current = null
      setLinkedListing(listingId)
    }
    const subscription = Linking.addEventListener('url', ({ url }) => receive(url))
    void Linking.getInitialURL().then(url => {
      if (url && !disposed && !receivedListing) receive(url)
    }).catch(() => {})
    return () => {
      disposed = true
      subscription.remove()
    }
  }, [])

  useEffect(() => {
    if (state === 'welcome' && linkedListing) {
      browseAsGuest()
      return
    }
    if (state !== 'guest' && state !== 'account') return
    let handled = false
    const openListing = () => {
      if (handled || !navigationRef.isReady()) return
      const routes = navigationRef.getRootState()?.routeNames ?? []
      if (!routes.includes('ListingDetail') || routes.includes('Chat') !== (state === 'account')) return
      const target = linkedListing ? { listingId: linkedListing } : state === 'account' ? continuation.current : null
      if (!target) return
      handled = true
      continuation.current = null
      if (linkedListing) setLinkedListing(null)
      const current = navigationRef.getCurrentRoute()
      if (current?.name === 'ListingDetail' && (current.params as ListingRoute | undefined)?.listingId === target.listingId) return
      navigationRef.dispatch(StackActions.push('ListingDetail', target))
    }
    const offReady = navigationRef.addListener('ready', openListing)
    const offState = navigationRef.addListener('state', openListing)
    openListing()
    return () => {
      offReady()
      offState()
    }
  }, [browseAsGuest, linkedListing, state])

  return rememberListing
}
