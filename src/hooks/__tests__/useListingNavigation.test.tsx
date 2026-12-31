import { useContext } from 'react'
import { Linking } from 'react-native'
import { act, render, waitFor } from '@testing-library/react-native'
import { ListingContinuation, ListingNavigationProvider, useListingNavigation } from '../useListingNavigation'
import { AuthProvider, useAuth } from '../../context/AuthContext'
import { listingIdFromUrl, listingShareUrl } from '../../lib/listingLinks'
import { navigationRef } from '../../lib/navigation'
import type { RootStackParamList } from '../../types'


let mockAuthChange: (event: string, session: unknown) => void
jest.mock('../../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: (callback: typeof mockAuthChange) => {
        mockAuthChange = callback
        return { data: { subscription: { unsubscribe: jest.fn() } } }
      },
    },
  },
}))

jest.mock('../../lib/navigation', () => ({
  navigationRef: {
    isReady: jest.fn(() => true),
    getCurrentRoute: jest.fn(),
    getRootState: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    dispatch: jest.fn(),
  },
}))

const listingId = 'f7cf6841-7da4-4d7f-a98e-a43475b0e3e5'
const listingUrl = listingShareUrl(listingId)
let receive: (event: { url: string }) => void
let remember: (listing: RootStackParamList["ListingDetail"] | null) => void
let authReady: boolean

function Probe() {
  const { isGuest, isSignedIn, loading, browseAsGuest } = useAuth()
  authReady = !loading
  remember = useContext(ListingContinuation)
  useListingNavigation(loading ? 'loading' : isSignedIn ? 'account' : isGuest ? 'guest' : 'welcome', browseAsGuest)
  return null
}

function displayStack(name: string, routeNames: string[], stack: string[] = [name]) {
  jest.mocked(navigationRef.getCurrentRoute).mockReturnValue({ name } as never)
  jest.mocked(navigationRef.getRootState).mockReturnValue({ routeNames, routes: stack.map(screen => ({ name: screen })) } as never)
}

async function launch() {
  render(
    <ListingNavigationProvider>
      <AuthProvider><Probe /></AuthProvider>
    </ListingNavigationProvider>,
  )
  await waitFor(() => expect(authReady).toBe(true))
}

beforeEach(() => {
  jest.clearAllMocks()
  authReady = false
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null)
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_event, handler) => {
    receive = handler
    return { remove: jest.fn() } as unknown as ReturnType<typeof Linking.addEventListener>
  })
  displayStack('Welcome', ['Welcome', 'SignIn'])
})

afterEach(() => jest.restoreAllMocks())

describe('listing links', () => {
  it('accepts only Axis listing URLs with one valid listing ID', () => {
    expect(listingIdFromUrl(listingUrl)).toBe(listingId)
    expect(listingIdFromUrl(listingUrl.replace('dataaxis.org', 'dataaxis.org.example'))).toBeNull()
    expect(listingIdFromUrl(listingUrl.replace('/listing/', '/terms'))).toBeNull()
    expect(listingIdFromUrl(listingUrl + '&id=' + listingId)).toBeNull()
    expect(listingIdFromUrl(listingShareUrl('not-a-listing'))).toBeNull()
  })

  it('opens a cold-start listing once, resumes the chosen offer across the auth remount, and returns to Welcome on sign-out', async () => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue(listingUrl)
    jest.mocked(navigationRef.getRootState).mockImplementationOnce(() => {
      displayStack('Main', ['Main', 'ListingDetail', 'SignIn'])
      return navigationRef.getRootState()
    })
    await launch()
    expect(navigationRef.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: 'PUSH',
      payload: { name: 'ListingDetail', params: { listingId } },
    }))

    displayStack('SignIn', ['Main', 'ListingDetail', 'SignIn'])
    remember({ listingId, resumeMessage: 'offer' })
    await act(async () => { receive({ url: listingUrl }) })
    displayStack('Main', ['Main', 'ListingDetail', 'Chat'])
    await act(async () => { mockAuthChange('SIGNED_IN', { access_token: 't', user: { id: 'u1' } }) })
    expect(navigationRef.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
      payload: { name: 'ListingDetail', params: { listingId, resumeMessage: 'offer' } },
    }))

    displayStack('Welcome', ['Welcome', 'SignIn'])
    await act(async () => { mockAuthChange('SIGNED_OUT', null) })
    expect(Linking.getInitialURL).toHaveBeenCalledTimes(1)
    expect(navigationRef.dispatch).toHaveBeenCalledTimes(2)
  })

  it('holds a warm link during sign-in and opens it after the account stack mounts', async () => {
    displayStack('TermsOfService', ['Welcome', 'CreateAccount', 'TermsOfService'], ['Welcome', 'CreateAccount', 'TermsOfService'])
    await launch()
    await act(async () => { receive({ url: listingUrl }) })
    expect(navigationRef.dispatch).not.toHaveBeenCalled()

    displayStack('Main', ['Main', 'ListingDetail', 'Chat'])
    await act(async () => { mockAuthChange('SIGNED_IN', { access_token: 't', user: { id: 'u1' } }) })
    expect(navigationRef.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      payload: { name: 'ListingDetail', params: { listingId } },
    }))
  })
})
