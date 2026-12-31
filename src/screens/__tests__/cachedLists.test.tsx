// A background refresh that fails leaves usable data and isError together.
// None of these screens should throw that data, or what was typed, away.
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import ManageListingsScreen from '../../screens/ManageListingsScreen';
import ProfileScreen from '../../screens/ProfileScreen';
import SavedScreen from '../SavedScreen';
import NotificationsScreen from '../NotificationsScreen';
import BlockedUsersScreen from '../BlockedUsersScreen';
import MessagesScreen from '../../screens/MessagesScreen';

const mockError = { isError: true, error: { message: 'Network request failed' }, isLoading: false, isPending: false, refetch: jest.fn() };
const mockMine = { id: 'l', title: 'Oak desk', price: 40, status: 'active', category: 'Furniture', views: 0, saves: 0,
  postedAgo: '1d', imageColor: '#eee', imageUrls: [], thumbUrls: [], isFree: false, isTrade: false };
const mockSaved = { ...mockMine, saved: true, condition: 'Good', description: '', pickup: '',
  badge: null, seller: { id: 's', name: 'Alex', year: 1, location: 'UCC', program: 'Science', dotColor: '#eee', avatarUrl: null } };
const mockIdle = { mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false };
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' }, signOut: jest.fn() }) }));
jest.mock('../../hooks/useListings', () => ({
  useMyListings: () => ({ ...mockError, data: [mockMine, { ...mockMine, id: 's', title: 'Lamp', status: 'sold', soldFor: 12 }] }),
  useMarkListingSold: () => mockIdle, useDeleteListing: () => mockIdle, useRelistListing: () => mockIdle,
}));
jest.mock('../../hooks/useProfile', () => ({ useCurrentProfile: () => ({ isLoading: false, isError: false, refetch: jest.fn(), data: {
  id: 'me', name: 'Alex', initials: 'A', program: '', location: '', bio: '', joinedDate: '', year: 1, verified: true,
  stats: { listings: 0, sold: 0, replyTime: '' }, avatarColor: '#000', avatarUrl: null } }) }));
jest.mock('../../hooks/useSavedListings', () => ({
  useSavedListings: () => ({ ...mockError, data: [mockSaved] }),
  useToggleSaved: () => mockIdle,
}));
jest.mock('../../hooks/useBlocks', () => ({
  useBlockedUsers: () => ({ ...mockError, data: [{ id: 'b', name: 'Alex', initials: 'A', avatarColor: '#eee', avatarUrl: null }] }),
  useUnblockUser: () => mockIdle,
}));
const mockMark = jest.fn();
const mockMarkAll = jest.fn();
let mockRead = false;
let mockUnread: number | undefined = 1;
jest.mock('../../hooks/useNotifications', () => ({
  useNotifications: () => ({ ...mockError, data: [
    { id: 'n', message: 'Saved your desk', type: 'listing_saved', listingId: 'l', createdAt: '2020-01-01', read: mockRead },
  ] }),
  useUnreadNotificationCount: () => ({ data: mockUnread, isError: mockUnread === undefined }),
  useMarkNotificationRead: () => ({ mutate: mockMark }),
  useMarkAllNotificationsRead: () => ({ mutate: mockMarkAll }),
}));
jest.mock('../../hooks/useMessages', () => ({
  useDeleteConversation: () => mockIdle,
  useConversations: () => ({ ...mockError, data: [{ partnerId: 'p', partner: { id: 'p', name: 'Ronit', initials: 'R', avatarColor: '#000', avatarUrl: null },
    listingId: 'l', listingTitle: 'Chem textbook', listingPrice: 4, listingThumbUrl: null, listingSold: false, lastMessageMine: false,
    lastMessage: 'hi', lastMessageAt: '1m', unreadCount: 0, type: 'Buying' }] }),
}));
const metrics = { frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };
const show = (node: React.ReactElement) => <SafeAreaProvider initialMetrics={metrics}><NavigationContainer>{node}</NavigationContainer></SafeAreaProvider>;
const navigation = { navigate: jest.fn(), goBack: jest.fn() } as never;

it('Manage listings keeps the loaded listings', () => {
  expect(render(show(<ManageListingsScreen navigation={navigation} route={{} as never} />)).queryByText('Oak desk')).toBeTruthy();
});
it('Profile keeps the loaded listings', () => {
  const view = render(show(<ProfileScreen navigation={navigation} />));
  expect(view.queryByText('Check your connection and try again.')).toBeNull();
});
it('Messages keeps the loaded inbox', () => {
  expect(render(show(<MessagesScreen navigation={navigation} />)).queryByText('Chem textbook')).toBeTruthy();
});

it('keeps saved listings visible after a failed refresh', () => {
  const view = render(show(<SavedScreen navigation={navigation} />));
  expect(view.queryByText('Oak desk')).toBeTruthy();
});

it('keeps blocked users visible after a failed refresh', () => {
  const view = render(show(<BlockedUsersScreen navigation={navigation} route={{} as never} />));
  expect(view.queryByText('Alex')).toBeTruthy();
});

it('switches inventory with one count per tab and keeps actions on the selected listing', () => {
  const navigate = jest.fn();
  const view = render(show(<ManageListingsScreen navigation={{ navigate } as never} route={{} as never} />));
  expect(view.getByText('Active  1')).toBeOnTheScreen();
  expect(view.getByRole('button', { name: 'Active  1', selected: true })).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Edit Oak desk'));
  expect(navigate).toHaveBeenCalledWith('EditListing', { listingId: 'l' });
  fireEvent.press(view.getByLabelText('Mark Oak desk as sold'));
  expect(mockIdle.mutate).toHaveBeenLastCalledWith('l', expect.anything());
  fireEvent.press(view.getByLabelText('Sold  1'));
  expect(view.getByRole('button', { name: 'Sold  1', selected: true })).toBeOnTheScreen();
  expect(view.queryByText('Oak desk')).toBeNull();
  expect(view.getByText('$12')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Relist Lamp'));
  expect(mockIdle.mutate).toHaveBeenLastCalledWith('s', expect.anything());
  expect(view.getByLabelText('Delete Lamp')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Create new listing'));
  expect(navigate).toHaveBeenLastCalledWith('CreateListing');
});

it('keeps unread notifications and their actions after a failed refresh', () => {
  const navigate = jest.fn();
  const view = render(show(<NotificationsScreen navigation={{ navigate } as never} route={{} as never} />));
  expect(view.getByRole('header', { name: 'Notifications' })).toBeOnTheScreen();
  fireEvent.press(view.getByRole('button', { name: 'Saved your desk', selected: true }));
  expect(mockMark).toHaveBeenCalledWith('n');
  expect(navigate).toHaveBeenCalledWith('ListingDetail', { listingId: 'l' });
  fireEvent.press(view.getByLabelText('Mark all notifications read'));
  expect(mockMarkAll).toHaveBeenCalled();
});

it('offers Mark all read while anything is unread, even past the end of the list', () => {
  mockRead = true;
  const screen = () => show(<NotificationsScreen navigation={{ navigate: jest.fn() } as never} route={{} as never} />);
  const view = render(screen());
  expect(view.getByLabelText('Mark all notifications read')).toBeOnTheScreen();
  mockUnread = undefined;
  view.rerender(screen());
  expect(view.getByLabelText('Mark all notifications read')).toBeOnTheScreen();
  mockUnread = 0;
  view.rerender(screen());
  expect(view.queryByLabelText('Mark all notifications read')).toBeNull();
});
