// Guest browsing, screen by screen (App Review Guideline 5.1.1(v)): products
// are open to anyone, account-based features are not. These pin the parts a
// reviewer actually taps — and one trap: a guest has no user id and a guest
// listing has no seller, so a naive `user?.id === listing.seller?.id` is
// `undefined === undefined` and would hand every guest the owner controls.

import React from 'react';
import { AccessibilityInfo, Alert, Dimensions, ScrollView, Share } from 'react-native';
import { render, screen, fireEvent, act } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Listing } from '../../types';

// Avatar -> avatarUrls -> lib/supabase pulls in native modules that don't exist
// under Jest; every screen's data comes from the mocked hooks below.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));

const mockAuth = {
  isGuest: true,
  isSignedIn: false,
  canBrowse: true,
  user: null as { id: string } | null,
  browseAsGuest: jest.fn(),
};
jest.mock('../../context/AuthContext', () => ({ useAuth: () => mockAuth }));

const mockUseListing = jest.fn();
const mockToggleSaved = jest.fn();
const mockIdleMutation = { mutate: jest.fn(), mutateAsync: jest.fn() };
jest.mock('../../hooks/useListings', () => ({
  useListing: () => mockUseListing(),
  useDiscoveryListings: () => ({}),
  useMarkListingSold: () => mockIdleMutation,
  useRelistListing: () => mockIdleMutation,
  useDeleteListing: () => mockIdleMutation,
}));
jest.mock('../../hooks/useSavedListings', () => ({
  useToggleSaved: () => ({ mutate: mockToggleSaved }),
}));
const mockProfile = jest.fn();
jest.mock('../../hooks/useProfile', () => ({ useProfile: () => mockProfile() }));
jest.mock('../../hooks/useReports', () => ({ useCreateReport: () => mockIdleMutation }));
jest.mock('../../hooks/useBlocks', () => ({ useBlockUser: () => mockIdleMutation }));

// MainScreen's session-wide hooks need a user and do nothing for a guest; the
// tabs themselves are stubbed so the test is about which one a guest gets.
jest.mock('../../hooks/useMessages', () => ({
  useMessagesRealtime: () => {},
  useUnreadConversationCount: () => mockAuth.isGuest ? 0 : 2,
}));
jest.mock('../../hooks/useNotifications', () => ({ useNotificationsRealtime: () => {} }));
jest.mock('../../hooks/useCatchUp', () => ({ useForegroundCatchUp: () => {} }));
jest.mock('../../context/NotificationBannerContext', () => ({
  useNotificationBanner: () => ({ show: jest.fn() }),
}));
function mockTab(label: string) {
  const { createElement } = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  return () => createElement(Text, null, label);
}
jest.mock('../HomeScreen', () => () => null);
jest.mock('../SearchScreen', () => mockTab('browse categories'));
jest.mock('../MessagesScreen', () => mockTab('signed-in inbox'));
jest.mock('../ProfileScreen', () => mockTab('signed-in profile'));

import ListingDetailScreen from '../ListingDetailScreen';
import MainScreen from '../MainScreen';
import WelcomeScreen from '../WelcomeScreen';

const navigate = jest.fn();
const goBack = jest.fn();
const navigation = { navigate, goBack } as never;

const seller = {
  id: 'seller-1',
  name: 'Aria K.',
  year: 2 as const,
  location: 'Elgin Hall',
  program: 'BMOS',
  dotColor: '#9E9EAE',
  avatarUrl: null,
};

function listing(over: Partial<Listing> = {}): Listing {
  return {
    id: 'l1',
    title: 'Organic Chem 2 textbook',
    price: 45,
    condition: 'Good',
    category: 'Textbooks',
    seller: null,
    saved: false,
    imageColor: '#E8E0F5',
    imageUrls: [],
    thumbUrls: [],
    badge: null,
    description: 'Great condition.',
    views: 3,
    postedAgo: '2d ago',
    isEdited: false,
    pickup: 'UCC',
    isFree: false,
    isTrade: false,
    status: 'active',
    ...over,
  };
}

function renderWithInsets(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, left: 0, right: 0, bottom: 34 },
      }}
    >
      {ui}
    </SafeAreaProvider>,
  );
}

function renderDetail(data: Listing, isError = false) {
  mockUseListing.mockReturnValue({ data, isLoading: false, isError, refetch: jest.fn() });
  return renderWithInsets(
    <ListingDetailScreen
      navigation={navigation}
      route={{ key: 'ListingDetail', name: 'ListingDetail', params: { listingId: data.id } }}
    />,
  );
}

function lastAlertTitle(): string | undefined {
  const calls = (Alert.alert as jest.Mock).mock.calls;
  return calls[calls.length - 1]?.[0];
}

function becomeGuest() {
  Object.assign(mockAuth, { isGuest: true, isSignedIn: false, user: null });
}

function signInAs(id: string) {
  Object.assign(mockAuth, { isGuest: false, isSignedIn: true, user: { id } });
}

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  navigate.mockReset();
  goBack.mockReset();
  mockToggleSaved.mockReset();
  mockProfile.mockReturnValue({ data: undefined });
  mockIdleMutation.mutate.mockReset();
  mockAuth.browseAsGuest.mockReset();
  becomeGuest();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('ListingDetail for a guest', () => {
  it('keeps listing details visible after a failed refresh', () => {
    renderDetail(listing(), true);
    expect(screen.queryByText('Great condition.')).toBeTruthy();
  });

  it('shows the product, but not who is selling it and not the owner controls', () => {
    renderDetail(listing());

    expect(screen.getByText('Organic Chem 2 textbook')).toBeOnTheScreen();
    expect(screen.getByText('Good condition · Posted 2d ago')).toBeOnTheScreen();
    expect(screen.getByText('$45')).toBeOnTheScreen();
    expect(screen.getByText('Great condition.')).toBeOnTheScreen();
    expect(screen.getByText('Sign in to see the seller')).toBeOnTheScreen();
    expect(screen.getByLabelText('Message seller')).toBeOnTheScreen();
    expect(screen.queryByText('This is your listing')).toBeNull();
    expect(screen.queryByLabelText('Edit listing')).toBeNull();
    expect(screen.queryByLabelText('Delete listing')).toBeNull();
  });

  it('says next to the posted time that a listing was edited, and only then', () => {
    const { unmount } = renderDetail(listing({ isEdited: true }));
    expect(screen.getByText(/Edited/)).toBeOnTheScreen();
    unmount();

    renderDetail(listing());
    expect(screen.queryByText(/Edited/)).toBeNull();
  });

  it('asks the guest to sign in instead of opening a chat', () => {
    renderDetail(listing());

    fireEvent.press(screen.getByLabelText('Message seller'));

    expect(lastAlertTitle()).toBe('Sign in to message sellers');
    expect(navigate).not.toHaveBeenCalledWith('Chat', expect.anything());
  });

  it('asks the guest to sign in instead of saving', () => {
    renderDetail(listing());

    fireEvent.press(screen.getByLabelText('Save listing'));

    expect(lastAlertTitle()).toBe('Sign in to save listings');
    expect(mockToggleSaved).not.toHaveBeenCalled();
  });

  it('asks the guest to sign in to see the seller or to report', () => {
    renderDetail(listing());

    fireEvent.press(screen.getByLabelText('Sign in to see the seller'));
    expect(lastAlertTitle()).toBe('Sign in to see sellers');

    fireEvent.press(screen.getByLabelText('Report or block'));
    expect(lastAlertTitle()).toBe('Sign in to report or block');
  });
});

describe('ListingDetail signed in (unchanged by guest mode)', () => {
  it('opens the chat with the seller, no prompt', () => {
    signInAs('buyer-1');
    renderDetail(listing({ seller }));

    fireEvent.press(screen.getByLabelText('Message seller'));

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(
      'Chat',
      expect.objectContaining({ partnerId: 'seller-1', listingId: 'l1' }),
    );
  });

  it("still gives the seller their owner controls on their own listing", () => {
    signInAs('seller-1');
    renderDetail(listing({ seller }));

    expect(screen.getByText('This is your listing')).toBeOnTheScreen();
    expect(screen.getByLabelText('Edit listing')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Message seller')).toBeNull();
  });
});

describe('Listing details', () => {
  it.each([[375, 375], [1024, 720]])('pages photos in the reading column at %i points and opens the viewer', async (width, page) => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 844, scale: 2, fontScale: 2 });
    renderDetail(listing({ imageUrls: ['first', 'second', 'third'] }));
    await act(async () => {});
    const pager = screen.UNSAFE_getAllByType(ScrollView).find(node => node.props.pagingEnabled)!;
    expect(pager.props.horizontal).toBe(true);
    expect(screen.getByText('1 of 3')).toBeOnTheScreen();
    fireEvent(pager, 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: page } } });
    expect(screen.getByText('2 of 3')).toBeOnTheScreen();
    fireEvent(screen.getByRole('adjustable'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(screen.getByText('3 of 3')).toBeOnTheScreen();
    fireEvent(screen.getByRole('adjustable'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(screen.getByText('3 of 3')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('View image 3 full screen'));
    expect(screen.getByLabelText('Close image viewer')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Close image viewer'));
    expect(screen.getByText('3 of 3')).toBeOnTheScreen();
  });

  it('keeps the last full-screen photo selected when returning to the listing', () => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 1 });
    renderDetail(listing({ imageUrls: ['first', 'second'] }));
    fireEvent.press(screen.getByLabelText('View image 1 full screen'));
    const viewerPager = screen.UNSAFE_getAllByType(ScrollView)
      .find(node => node.props.pagingEnabled && node.props.contentOffset)!;
    fireEvent(viewerPager, 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 390 } } });
    fireEvent.press(screen.getByLabelText('Close image viewer'));
    expect(screen.getByRole('adjustable')).toHaveAccessibilityValue({ now: 2, text: '2 of 2' });
  });

  it('hides missing pickup and photos and shares a giveaway with its price label once', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'dismissedAction' });
    renderDetail(listing({ id: 'f7cf6841-7da4-4d7f-a98e-a43475b0e3e5', pickup: ' ', isFree: true, price: 0, condition: 'Like new' }));
    expect(screen.getByText('Free')).toBeOnTheScreen();
    expect(screen.getByText('Like new · Posted 2d ago')).toBeOnTheScreen();
    expect(screen.queryByText('Make offer')).toBeNull();
    expect(screen.queryByText('Campus pickup')).toBeNull();
    expect(screen.queryByRole('adjustable')).toBeNull();
    expect(screen.queryByLabelText(/full screen/)).toBeNull();
    await act(async () => { fireEvent.press(screen.getByLabelText('Share listing')); });
    expect(share).toHaveBeenCalledWith({ message: 'Organic Chem 2 textbook — Free on Axis\nhttps://dataaxis.org/listing/?id=f7cf6841-7da4-4d7f-a98e-a43475b0e3e5' });
  });

  it('keeps a trade offer and a seller profile message in the same listing thread', async () => {
    signInAs('buyer');
    const profile = { ...seller, verified: true };
    mockProfile.mockReturnValue({ data: profile });
    renderDetail(listing({ seller, price: 0, isTrade: true, thumbUrls: ['photo'] }));
    await act(async () => {});
    expect(screen.getByText('Trade')).toBeOnTheScreen();
    expect(screen.getByText('BMOS · Year 2')).toBeOnTheScreen();
    expect(screen.getByText('UCC')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('View seller Aria K.'));
    const chat = { listingId: 'l1', partnerId: seller.id, listingIsTrade: true, listingThumbUrl: 'photo' };
    expect(navigate).toHaveBeenCalledWith('SellerProfile', { seller: profile, chat: expect.objectContaining(chat) });
    fireEvent.press(screen.getByText('Make offer'));
    expect(navigate).toHaveBeenCalledWith('Chat', expect.objectContaining({
      ...chat, draftNonce: expect.any(Number), draftMessage: expect.stringContaining('trade'),
    }));
    fireEvent.press(screen.getByLabelText('Report or block'));
    expect(screen.getByText(/Block Aria/)).toBeOnTheScreen();
  });

  it('announces sold items and rolls back a failed save', async () => {
    signInAs('buyer');
    renderDetail(listing({ seller, status: 'sold' }));
    await act(async () => {});
    expect(screen.getByText(/Sold · Good condition/)).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Save listing'));
    expect(screen.getByLabelText('Remove from saved')).toBeOnTheScreen();
    act(() => mockToggleSaved.mock.calls[0][1].onError());
    expect(screen.getByLabelText('Save listing')).toBeOnTheScreen();
  });

  it.each([['active', 'Mark as sold'], ['sold', 'Relist']] as const)('keeps owner actions for %s listings', (status, label) => {
    signInAs(seller.id);
    renderDetail(listing({ seller, status }));
    expect(screen.queryByLabelText('Save listing')).toBeNull();
    expect(screen.queryByLabelText('Report or block')).toBeNull();
    fireEvent.press(screen.getByLabelText('Edit listing'));
    expect(navigate).toHaveBeenCalledWith('EditListing', { listingId: 'l1' });
    fireEvent.press(screen.getByLabelText(label));
    expect(mockIdleMutation.mutate).toHaveBeenCalledWith('l1', expect.anything());
    fireEvent.press(screen.getByLabelText('Delete listing'));
    expect(lastAlertTitle()).toBe('Delete listing?');
    expect(mockIdleMutation.mutate).toHaveBeenCalledTimes(1);
  });

  it('offers retry for a failed initial load', () => {
    const refetch = jest.fn();
    mockUseListing.mockReturnValue({ isError: true, error: new Error('Network request failed'), refetch });
    renderWithInsets(<ListingDetailScreen navigation={navigation}
      route={{ key: 'ListingDetail', name: 'ListingDetail', params: { listingId: 'l1' } }} />);
    fireEvent.press(screen.getByText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it('offers a way back for a removed listing', () => {
    mockUseListing.mockReturnValue({ data: null });
    renderWithInsets(<ListingDetailScreen navigation={navigation}
      route={{ key: 'ListingDetail', name: 'ListingDetail', params: { listingId: 'removed' } }} />);
    expect(screen.getByText('This listing is no longer available.')).toBeOnTheScreen();
    fireEvent.press(screen.getByText('Go back'));
    expect(goBack).toHaveBeenCalled();
  });
});

describe('MainScreen for a guest', () => {
  const renderMain = () =>
    renderWithInsets(<MainScreen navigation={navigation} route={{} as never} />);

  it.each([
    ['Inbox', 'Talk to sellers', 'signed-in inbox'],
    ['Profile', "You're browsing as a guest", 'signed-in profile'],
  ])('replaces the %s tab with a way to sign in', (tab, heading, realTab) => {
    renderMain();

    fireEvent.press(screen.getByLabelText(tab));

    expect(screen.getByText(heading)).toBeOnTheScreen();
    expect(screen.queryByText(realTab)).toBeNull();
    fireEvent.press(screen.getByLabelText('Sign in'));
    expect(navigate).toHaveBeenLastCalledWith('SignIn');
  });

  it('shows the four labelled tabs and opens Search for a guest', () => {
    renderMain();
    expect(screen.getAllByRole('tab').map(tab => tab.props.accessibilityLabel))
      .toEqual(['Home', 'Search', 'Inbox', 'Profile']);
    fireEvent.press(screen.getByText('Search'));
    expect(screen.getByRole('tab', { name: 'Search', selected: true })).toBeOnTheScreen();
    expect(screen.getByText('browse categories')).toBeOnTheScreen();
  });

  it('keeps the legal documents reachable from the guest Profile tab', () => {
    renderMain();
    fireEvent.press(screen.getByLabelText('Profile'));

    fireEvent.press(screen.getByText('Privacy policy'));

    expect(navigate).toHaveBeenLastCalledWith('PrivacyPolicy');
  });

  it('asks a guest to sign in instead of opening Create listing', () => {
    renderMain();

    fireEvent.press(screen.getByLabelText('Create listing'));

    expect(lastAlertTitle()).toBe('Sign in to sell');
    expect(navigate).not.toHaveBeenCalledWith('CreateListing');
  });

  it('gives a signed-in user the real tabs', () => {
    signInAs('u1');
    renderMain();

    fireEvent.press(screen.getByLabelText('Inbox'));

    expect(screen.getByText('signed-in inbox')).toBeOnTheScreen();
    expect(screen.getByText('2')).toBeOnTheScreen();
    expect(screen.getByLabelText('Inbox')).toHaveAccessibilityValue({ text: '2 unread' });
    fireEvent.press(screen.getByLabelText('Create listing'));
    expect(navigate).toHaveBeenCalledWith('CreateListing');
    expect(screen.getByRole('tab', { name: 'Inbox', selected: true })).toBeOnTheScreen();
  });
});

describe('Welcome', () => {
  it('offers browsing without an account', async () => {
    mockAuth.isGuest = false;
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    renderWithInsets(<WelcomeScreen navigation={navigation} route={{} as never} />);
    await act(async () => {});

    expect(screen.getByRole('header', { name: /Good finds.*Right on campus/s })).toBeOnTheScreen();
    fireEvent.press(screen.getByText('Create account'));
    expect(navigate).toHaveBeenLastCalledWith('CreateAccount');
    fireEvent.press(screen.getByText('Sign in'));
    expect(navigate).toHaveBeenLastCalledWith('SignIn');
    fireEvent.press(screen.getByText('Browse without an account'));

    expect(mockAuth.browseAsGuest).toHaveBeenCalledTimes(1);
  });
});
