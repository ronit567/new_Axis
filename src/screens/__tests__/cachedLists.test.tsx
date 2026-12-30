// A background refresh that fails leaves usable data and isError together.
// None of these screens should throw that data, or what was typed, away.
import { render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import ManageListingsScreen from '../../screens/ManageListingsScreen';
import ProfileScreen from '../../screens/ProfileScreen';
import MessagesScreen from '../../screens/MessagesScreen';

const mockError = { isError: true, error: { message: 'Network request failed' }, isLoading: false, isPending: false, refetch: jest.fn() };
const mockMine = { id: 'l', title: 'Oak desk', price: 40, status: 'active', category: 'Furniture', views: 0, saves: 0,
  postedAgo: '1d', imageColor: '#eee', imageUrls: [], thumbUrls: [], isFree: false, isTrade: false };
const mockIdle = { mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false };
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' }, signOut: jest.fn() }) }));
jest.mock('../../hooks/useListings', () => ({
  useMyListings: () => ({ ...mockError, data: [mockMine] }),
  useMarkListingSold: () => mockIdle, useDeleteListing: () => mockIdle, useRelistListing: () => mockIdle,
}));
jest.mock('../../hooks/useProfile', () => ({ useCurrentProfile: () => ({ isLoading: false, isError: false, refetch: jest.fn(), data: {
  id: 'me', name: 'Alex', initials: 'A', program: '', location: '', bio: '', joinedDate: '', year: 1, verified: true,
  stats: { listings: 0, sold: 0, replyTime: '' }, avatarColor: '#000', avatarUrl: null } }) }));
jest.mock('../../hooks/useMessages', () => ({
  useDeleteConversation: () => mockIdle,
  useConversations: () => ({ ...mockError, data: [{ partnerId: 'p', partner: { id: 'p', name: 'Ronit', initials: 'R', avatarColor: '#000', avatarUrl: null },
    listingId: 'l', listingTitle: 'Chem textbook', listingPrice: 4, listingThumbUrl: null, listingImageColor: '#eee',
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
