import { Linking } from 'react-native'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import { useListingNavigation } from '../useListingNavigation'
import { listingIdFromUrl, listingShareUrl } from '../../lib/listingLinks'
import { navigationRef } from '../../lib/navigation'

jest.mock('../../lib/navigation', () => ({
  navigationRef: {
    isReady: jest.fn(() => true),
    getCurrentRoute: jest.fn(() => ({ name: 'Main' })),
    getRootState: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    dispatch: jest.fn(),
  },
}))

const listingId = 'f7cf6841-7da4-4d7f-a98e-a43475b0e3e5'
const listingUrl = listingShareUrl(listingId)
type BrowseState = Parameters<typeof useListingNavigation>[0]

describe('listing links', () => {
  let receive: (event: { url: string }) => void

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null)
    jest.spyOn(Linking, 'addEventListener').mockImplementation((_event, handler) => {
      receive = handler
      return { remove: jest.fn() } as unknown as ReturnType<typeof Linking.addEventListener>
    })
  })

  afterEach(() => jest.restoreAllMocks())

  it('accepts only Axis listing URLs with one valid listing ID', () => {
    expect(listingIdFromUrl(listingUrl)).toBe(listingId)
    expect(listingIdFromUrl(listingUrl.replace('dataaxis.org', 'dataaxis.org.example'))).toBeNull()
    expect(listingIdFromUrl(listingUrl.replace('/listing/', '/terms'))).toBeNull()
    expect(listingIdFromUrl(listingUrl + '&id=' + listingId)).toBeNull()
    expect(listingIdFromUrl(listingShareUrl('not-a-listing'))).toBeNull()
  })

  it('holds the cold-start link until it can open it over the guest feed', async () => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue(listingUrl)
    jest.mocked(navigationRef.getRootState).mockReturnValue({ routeNames: ['Welcome'] } as never)
    const browseAsGuest = jest.fn()
    const { rerender } = renderHook(
      ({ state }: { state: BrowseState }) => useListingNavigation(state, browseAsGuest),
      { initialProps: { state: 'loading' } },
    )
    await act(async () => {})
    expect(browseAsGuest).not.toHaveBeenCalled()
    rerender({ state: 'welcome' })
    expect(browseAsGuest).toHaveBeenCalledTimes(1)
    expect(navigationRef.dispatch).not.toHaveBeenCalled()
    jest.mocked(navigationRef.getRootState).mockReturnValue({ routeNames: ['Main', 'ListingDetail'] } as never)
    rerender({ state: 'guest' })
    expect(navigationRef.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: 'PUSH',
      payload: { name: 'ListingDetail', params: { listingId } },
    }))
  })

  it('resumes the guest offer only when the signed-in stack includes chat', async () => {
    jest.mocked(navigationRef.getRootState).mockReturnValue({ routeNames: ['Main', 'ListingDetail'] } as never)
    const browseAsGuest = jest.fn()
    const { result, rerender } = renderHook(
      ({ state }: { state: BrowseState }) => useListingNavigation(state, browseAsGuest),
      { initialProps: { state: 'guest' } },
    )
    result.current({ listingId, resumeMessage: 'offer' })
    rerender({ state: 'loading' })
    expect(navigationRef.dispatch).not.toHaveBeenCalled()
    jest.mocked(navigationRef.getRootState).mockReturnValue({ routeNames: ['Main', 'ListingDetail', 'Chat'] } as never)
    rerender({ state: 'account' })
    expect(navigationRef.dispatch).toHaveBeenCalledTimes(1)
    expect(navigationRef.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      payload: { name: 'ListingDetail', params: { listingId, resumeMessage: 'offer' } },
    }))
    await act(async () => { receive({ url: listingUrl }) })
    await waitFor(() => expect(navigationRef.dispatch).toHaveBeenCalledTimes(2))
  })
})
