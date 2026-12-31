import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Message, RootStackParamList } from '../../types';
import ChatScreen from '../ChatScreen';

const mockPartner = { id: 'p', name: 'Alex', initials: 'A', avatarColor: '' };
const mockProfile = jest.fn();
const navigate = jest.fn();
const mockSend = jest.fn();
const mockReact = jest.fn();
const mockMessages: Message[] = [];
jest.mock('../../lib/push/invitation', () => ({ invitePushPermission: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'new-message' }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../hooks/useBlocks', () => ({ useBlockUser: jest.fn() }));
jest.mock('../../hooks/useReports', () => ({ useCreateReport: jest.fn() }));
jest.mock('../../hooks/useProfile', () => ({ useProfile: () => mockProfile() }));
jest.mock('../../hooks/useMessages', () => ({
  useMessages: () => ({ data: mockMessages }),
  useComposer: () => ['Draft', jest.fn()],
  useSendMessage: () => ({ mutate: mockSend }),
  useMessageReactions: () => ({ mutate: mockReact }),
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
  jest.clearAllMocks();
  mockMessages.length = 0;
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

const message: Message = {
  id: 'original', senderId: 'p', receiverId: 'me', listingId: null,
  body: 'I can meet at Weldon.', createdAt: '2026-07-01T12:00:00Z', readAt: null,
};

it('quotes the selected message in the composer and sends its ID', () => {
  mockMessages.push(message);
  show({});
  fireEvent(screen.getByLabelText(message.body), 'longPress');
  fireEvent.press(screen.getByRole('button', { name: 'Reply' }));
  expect(screen.getByText('Replying to Alex')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  expect(mockSend).toHaveBeenCalledWith({
    id: 'new-message', receiverId: 'p', listingId: null, body: 'Draft', replyToId: 'original',
  }, expect.objectContaining({ onSuccess: expect.any(Function) }));
  expect(screen.queryByText('Replying to Alex')).toBeNull();
});

it('removes the selected reaction without affecting the partner reaction', () => {
  mockMessages.push({ ...message, reactions: [{ userId: 'p', emoji: '👍' }, { userId: 'me', emoji: '👍' }] });
  show({});
  fireEvent.press(screen.getByRole('button', { name: '2 Like' }));
  fireEvent.press(screen.getByRole('button', { name: 'Remove like reaction' }));
  expect(mockReact).toHaveBeenCalledWith({ messageId: 'original', emoji: null });
});

it('shows pickup guidance in a new listing thread', () => {
  show({ listingId: 'desk' });
  expect(screen.getByRole('header', { name: 'Meet safely' })).toBeOnTheScreen();
});

it('omits listing pickup guidance from a general conversation', () => {
  show({});
  expect(screen.queryByText('Meet safely')).toBeNull();
});
