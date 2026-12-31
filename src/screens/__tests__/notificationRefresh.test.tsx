import { AppState } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { useNotificationsRealtime } from '../../hooks/useNotifications';
import NotificationsScreen from '../../screens/NotificationsScreen';

const mockList = jest.fn();
const mockMarkRead = jest.fn().mockResolvedValue(undefined);
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../repositories/NotificationRepository', () => ({ NotificationRepository: {
  list: () => mockList(),
  unreadCount: () => Promise.resolve(0),
  subscribe: () => () => {},
  markRead: (id: string) => mockMarkRead(id),
} }));

const metrics = { frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };
const before = AppState.currentState;
afterEach(() => { AppState.currentState = before; jest.useRealTimers(); });

it.each(['a list', 'an empty list', 'no data'])('handles failed polls after loading %s', async initial => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  const message = 'Alex saved your listing';
  mockList.mockReset().mockRejectedValue(new Error('Network request failed'));
  if (initial !== 'no data') {
    mockList.mockResolvedValueOnce(initial === 'a list'
      ? [{ id: 'n', type: 'listing_saved', message, read: false, createdAt: new Date().toISOString() }]
      : []);
  }
  function Shell() {
    useNotificationsRealtime();
    return <NotificationsScreen navigation={{ goBack: jest.fn() } as never} route={{} as never} />;
  }
  const view = render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider initialMetrics={metrics}><NavigationContainer><Shell /></NavigationContainer></SafeAreaProvider>
    </QueryClientProvider>,
  );
  await act(async () => { await jest.advanceTimersByTimeAsync(100); });
  await act(async () => { await jest.advanceTimersByTimeAsync(16000); });
  expect(mockList).toHaveBeenCalledTimes(2);
  if (initial === 'a list') expect(view.queryByText(message)).toBeTruthy();
  if (initial === 'an empty list') expect(view.queryByText(/all caught up/)).toBeTruthy();
  expect(!!view.queryByText('Try again')).toBe(initial === 'no data');
  view.unmount();
  client.clear();
});

it('opens a listing from its search match and marks the notification read', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity } },
  });
  const navigate = jest.fn();
  const message = 'A new listing matches one of your saved searches';
  mockList.mockReset().mockResolvedValue([{
    id: 'match', type: 'search_match', listingId: 'listing', message, read: false, createdAt: new Date().toISOString(),
  }]);
  mockMarkRead.mockClear();
  const view = render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider initialMetrics={metrics}>
        <NotificationsScreen navigation={{ goBack: jest.fn(), navigate } as never} route={{} as never} />
      </SafeAreaProvider>
    </QueryClientProvider>,
  );
  fireEvent.press(await view.findByRole('button', { name: message }));
  expect(navigate).toHaveBeenCalledWith('ListingDetail', { listingId: 'listing' });
  await waitFor(() => expect(mockMarkRead).toHaveBeenCalledWith('match'));
  view.unmount();
  client.clear();
});
