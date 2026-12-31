import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Linking } from 'react-native'
import { StackActions } from '@react-navigation/native'
import { listingIdFromUrl } from '../lib/listingLinks'
import { navigationRef } from '../lib/navigation'
import type { RootStackParamList } from '../types'

type ListingRoute = RootStackParamList['ListingDetail']
type BrowseState = 'loading' | 'welcome' | 'guest' | 'account'
type PendingNavigation = {
  link: string | null
  continuation: ListingRoute | null
}

const AUTH_ROUTES = new Set(['SignIn', 'CreateAccount', 'VerifyEmail', 'ForgotPassword', 'ResetPassword', 'SetupProfile'])

const ListingNavigation = createContext<{ pending: PendingNavigation; linkRevision: number } | null>(null)
export const ListingContinuation = createContext<(listing: ListingRoute | null) => void>(() => {})

// AuthProvider remounts its children when the account changes. A launch URL
// and a guest's explicit chat intent belong to this app session, above that key.
export function ListingNavigationProvider({ children }: { children: ReactNode }) {
  const pending = useRef<PendingNavigation>({ link: null, continuation: null }).current
  const [linkRevision, setLinkRevision] = useState(0)
  const value = useMemo(() => ({ pending, linkRevision }), [linkRevision, pending])
  const remember = useMemo(() => (listing: ListingRoute | null) => {
    pending.continuation = listing
  }, [pending])

  useEffect(() => {
    let disposed = false
    let receivedListing = false
    const receive = (url: string) => {
      const listingId = listingIdFromUrl(url)
      if (!listingId) return
      receivedListing = true
      pending.link = listingId
      if (pending.continuation?.listingId !== listingId) pending.continuation = null
      setLinkRevision(revision => revision + 1)
    }
    const subscription = Linking.addEventListener('url', ({ url }) => receive(url))
    void Linking.getInitialURL().then(url => {
      if (url && !disposed && !receivedListing) receive(url)
    }).catch(() => {})
    return () => {
      disposed = true
      subscription.remove()
    }
  }, [pending])

  return (
    <ListingNavigation.Provider value={value}>
      <ListingContinuation.Provider value={remember}>{children}</ListingContinuation.Provider>
    </ListingNavigation.Provider>
  )
}

export function useListingNavigation(state: BrowseState, browseAsGuest: () => void) {
  const context = useContext(ListingNavigation)
  const pending = context?.pending
  const linkRevision = context?.linkRevision

  useEffect(() => {
    if (!pending || state === 'loading') return
    let enteringGuest = false
    const openListing = () => {
      if (!navigationRef.isReady()) return

      const current = navigationRef.getCurrentRoute()
      // An incoming link must not take focus from an auth form. It is held
      // until the flow completes or the person backs out.
      const stack = navigationRef.getRootState()
      if (!current || AUTH_ROUTES.has(current.name) || stack?.routes?.some(route => AUTH_ROUTES.has(route.name))) return
      if (state === 'welcome') {
        if (current.name === 'Welcome') {
          pending.continuation = null
          if (pending.link && !enteringGuest) {
            enteringGuest = true
            browseAsGuest()
          }
        }
        return
      }

      const routes = stack?.routeNames ?? []
      if (!routes.includes('ListingDetail') || routes.includes('Chat') !== (state === 'account')) return
      if (state === 'guest' && current.name === 'Main') pending.continuation = null
      const target = state === 'account' && pending.continuation
        ? pending.continuation
        : pending.link ? { listingId: pending.link } : null
      if (!target) return

      pending.link = null
      pending.continuation = null
      const currentListing = current.params as ListingRoute | undefined
      if (current.name === 'ListingDetail' && currentListing?.listingId === target.listingId) return
      navigationRef.dispatch(StackActions.push('ListingDetail', target))
    }
    const offReady = navigationRef.addListener('ready', openListing)
    const offState = navigationRef.addListener('state', openListing)
    openListing()
    return () => {
      offReady()
      offState()
    }
  }, [browseAsGuest, linkRevision, pending, state])
}
