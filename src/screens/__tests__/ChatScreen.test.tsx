import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { RootStackParamList } from '../../types';
import ChatScreen from '../ChatScreen';

const mockPartner = { id: 'p', name: 'Alex', initials: 'A', avatarColor: '' };
const mockProfile = jest.fn();
const navigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../hooks/useBlocks', () => ({ useBlockUser: jest.fn() }));
jest.mock('../../hooks/useReports', () => ({ useCreateReport: jest.fn() }));
jest.mock('../../hooks/useProfile', () => ({ useProfile: () => mockProfile() }));
jest.mock('../../hooks/useMessages', () => ({
  useMessages: () => ({ data: [] }),
  useComposer: () => ['Draft', jest.fn()],
  useSendMessage: jest.fn(),
  useReadReceipts: jest.fn(),
}));

function show(listing: Partial<RootStackParamList['Chat']>) {
  const params = { partner: mockPartner, partnerId: 'p', listingId: null, ...listing };
  render(
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 375, height: 812 }, insets: { top: 44, bottom: 34, left: 0, right: 0 },
    }}>
      <ChatScreen navigation={{ navigate } as never} route={{ key: 'chat', name: 'Chat', params }} />
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  navigate.mockClear();
  mockProfile.mockReturnValue({ data: mockPartner });
});

it('opens the profile from the name and the listing from its single preview', () => {
  show({ listingId: 'desk', listingTitle: 'Oak desk', listingPrice: 0, listingIsFree: true });
  expect(screen.getByRole('button', { name: 'View listing' })).toHaveAccessibilityValue({ text: 'Oak desk, Free' });
  expect(screen.queryByText('View')).toBeNull();
  fireEvent.press(screen.getByText('Alex'));
  expect(navigate).toHaveBeenCalledWith('SellerProfile', { seller: mockPartner, fromChat: true });
  fireEvent.press(screen.getByText('Free'));
  expect(navigate).toHaveBeenCalledWith('ListingDetail', { listingId: 'desk' });
  expect(screen.getByDisplayValue('Draft')).toBeOnTheScreen();
});

it('keeps a missing listing and a loading profile out of navigation', () => {
  mockProfile.mockReturnValue({ data: undefined });
  show({ listingTitle: 'Oak desk' });
  expect(screen.queryByLabelText('View listing')).toBeNull();
  expect(screen.getByLabelText("View Alex's profile")).toBeDisabled();
  fireEvent.press(screen.getByText('Oak desk'));
  fireEvent.press(screen.getByText('Alex'));
  expect(navigate).not.toHaveBeenCalled();
});
