import type { PropsWithChildren } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react-native'
import { usePushTapRouting } from '../usePushNotifications'
import { queryKeys } from '../queryKeys'

const mockUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const mockNotificationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const mockListingId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const mockAcknowledge = jest.fn()
const mockNavigate = jest.fn()

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ loading: false, isSignedIn: true, user: { id: mockUserId } }),
}))
jest.mock('../useProfile', () => ({ useCurrentProfile: () => ({ data: {} }) }))
jest.mock('../../repositories/PushRepository', () => ({
  PushRepository: {
    resolveListingTarget: async () => mockListingId,
    acknowledgeListingNotification: (...args: unknown[]) => mockAcknowledge(...args),
  },
}))
jest.mock('../../lib/push/lifecycle', () => ({}))
jest.mock('../../lib/push/native', () => ({
  addResponseListener: () => () => {},
  clearLastResponse: () => {},
  getLastResponse: () => ({
    id: 'listing-update',
    isDefaultAction: true,
    data: {
      v: 1,
      type: 'listing',
      recipient_id: mockUserId,
      notification_id: mockNotificationId,
    },
  }),
}))
jest.mock('../../lib/navigation', () => ({
  navigationRef: {
    isReady: () => true,
    getRootState: () => ({ routeNames: ['Chat', 'Notifications'] }),
    navigate: (...args: unknown[]) => mockNavigate(...args),
    addListener: () => () => {},
  },
}))

it('opens the listing before retrying a transient account-scoped notification read', async () => {
  mockAcknowledge.mockRejectedValueOnce({ code: '' }).mockResolvedValueOnce(undefined)
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const invalidate = jest.spyOn(client, 'invalidateQueries')
  const { unmount } = renderHook(usePushTapRouting, {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })

  await waitFor(() => expect(mockAcknowledge).toHaveBeenCalledTimes(1))
  expect(mockNavigate).toHaveBeenCalledWith('ListingDetail', { listingId: mockListingId })
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({
    queryKey: queryKeys.unreadNotificationCount(mockUserId),
  }), { timeout: 2000 })
  expect(mockAcknowledge.mock.calls).toEqual([
    [mockNotificationId, mockUserId],
    [mockNotificationId, mockUserId],
  ])
  expect(mockNavigate).toHaveBeenCalledTimes(1)
  unmount()
  client.clear()
})
