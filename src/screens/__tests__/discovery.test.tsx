import { AccessibilityInfo, Alert, Dimensions, FlatList, Share } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { LISTING_CATEGORIES } from '../../constants/categories';
import { gridColumnsFor } from '../../lib/layout';
import HomeScreen from '../HomeScreen';
import ProfileScreen from '../ProfileScreen';
import SellerProfileScreen from '../SellerProfileScreen';
import SavedScreen from '../SavedScreen';
import SearchScreen from '../SearchScreen';
import { SavedSearchAlertRepository } from '../../repositories/SavedSearchAlertRepository';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const mockProfile = {
  id: '1', name: 'Maya Chen', initials: 'MC', program: 'Engineering', location: 'London',
  bio: '', joinedDate: '2026-09-01', year: 2, verified: true, avatarColor: '#EEE8F8',
  avatarUrl: null, stats: { listings: 1, sold: 0, replyTime: '' },
};
const mockAuth = { isGuest: false };
const mockSearch = jest.fn();
const mockCounts = jest.fn();
const mockDiscovery = jest.fn();
const mockFeed = jest.fn();
const mockSaved = jest.fn();
const mockSave = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../hooks/useProfile', () => ({
  useCurrentProfile: () => ({ data: mockProfile }),
}));
jest.mock('../../hooks/useNotifications', () => ({
  useUnreadNotificationCount: () => ({ data: 2 }),
}));
jest.mock('../../hooks/useReports', () => ({ useCreateReport: () => ({}) }));
jest.mock('../../hooks/useBlocks', () => ({ useBlockUser: () => ({}) }));
jest.mock('../../hooks/useListings', () => ({
  useSellerListings: () => mockSaved(),
  useMyListings: () => mockSaved(),
  useListings: (category?: string) => mockFeed(category),
  useSearchListings: (...args: unknown[]) => mockSearch(...args),
  useListingCategoryCounts: () => mockCounts(),
  useDiscoveryListings: () => mockDiscovery(),
}));
jest.mock('../../hooks/useSavedListings', () => ({
  useSavedListings: () => mockSaved(),
  useToggleSaved: () => ({ mutate: mockSave }),
}));

const navigate = jest.fn();
const openSearch = jest.fn();
const goBack = jest.fn();
const navigation = { navigate, goBack } as never;
const item = { id: '1', title: 'Chair', price: 45, saved: false, thumbUrls: [], status: 'active', postedAgo: '3h ago' };
const results = { data: { pages: [{ items: [item] }] } };

function mount(ui: React.ReactElement) {
  return render(ui, {
    wrapper: ({ children }) => (
      <SafeAreaProvider initialMetrics={{
        frame: { width: 390, height: 844, x: 0, y: 0 },
        insets: { top: 54, bottom: 34, left: 0, right: 0 },
      }}>
        {children}
      </SafeAreaProvider>
    ),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  // Jest Expo supplies a mock here. A resolved value survives restoreAllMocks.
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  mockAuth.isGuest = false;
  mockFeed.mockReturnValue(results);
  mockSearch.mockReturnValue(results);
  mockCounts.mockReturnValue({});
  mockDiscovery.mockReturnValue({});
  mockSaved.mockReturnValue({ data: [item] });
});

afterEach(() => jest.restoreAllMocks());

it('opens search, filters, Saved and notifications from Home', () => {
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  expect(screen.getByRole('header', { name: 'Hi, Maya' })).toBeOnTheScreen();
  expect(screen.getByText('Western University')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Search listings'));
  expect(openSearch).toHaveBeenLastCalledWith('search');
  fireEvent.press(screen.getByLabelText('Filters'));
  expect(openSearch).toHaveBeenLastCalledWith('filters');
  fireEvent.press(screen.getByLabelText('Saved'));
  expect(navigate).toHaveBeenCalledWith('Saved');
  fireEvent.press(screen.getByLabelText('Notifications, 2 unread'));
  expect(navigate).toHaveBeenCalledWith('Notifications');
});

it('shows Sign in and keeps search available for guests', () => {
  mockAuth.isGuest = true;
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  expect(screen.getByRole('header', { name: 'Hi there' })).toBeOnTheScreen();
  expect(screen.getByText('New at Western')).toBeOnTheScreen();
  expect(screen.getByLabelText('Search listings')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Saved')).toBeNull();
  expect(screen.queryByLabelText(/Notifications/)).toBeNull();
  fireEvent.press(screen.getByText('Sign in'));
  expect(navigate).toHaveBeenCalledWith('SignIn');
});

it('keeps Home identity and categories visible while search folds on scroll', () => {
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  const grid = screen.getByTestId('feed-All');
  const scroll = (y: number, viewportHeight = 620, contentHeight = 1200) =>
    fireEvent.scroll(grid, {
      nativeEvent: {
        contentOffset: { x: 0, y },
        contentSize: { height: contentHeight },
        layoutMeasurement: { height: viewportHeight },
      },
    });
  fireEvent(grid, 'scrollBeginDrag', pageEvent(0));
  scroll(56, 620, 740);
  expect(screen.getByRole('header', { name: 'New at Western' })).toBeOnTheScreen();
  scroll(80);
  expect(screen.queryByRole('header', { name: 'New at Western' })).toBeNull();
  expect(screen.getByRole('header', { name: 'Hi, Maya' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Western University')).toBeOnTheScreen();
  expect(screen.getByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
  expect(screen.getByRole('tab', { name: 'Textbooks' })).toBeOnTheScreen();
  expect(screen.queryByLabelText('Saved')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Search listings' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull();
  scroll(580);
  scroll(480, 720);
  expect(screen.queryByRole('header', { name: 'New at Western' })).toBeNull();
  scroll(468, 720);
  expect(screen.queryByRole('header', { name: 'New at Western' })).toBeNull();
  scroll(446, 720);
  expect(screen.getByRole('header', { name: 'New at Western' })).toBeOnTheScreen();
  expect(screen.getByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
  expect(screen.getByLabelText('Notifications, 2 unread')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Search listings' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Filters' })).toBeOnTheScreen();
  scroll(424);
  expect(screen.getByRole('header', { name: 'New at Western' })).toBeOnTheScreen();
  scroll(490);
  expect(screen.queryByRole('header', { name: 'New at Western' })).toBeNull();
  fireEvent(grid, 'scrollEndDrag', pageEvent(0));
  scroll(0);
  expect(screen.getByRole('header', { name: 'New at Western' })).toBeOnTheScreen();
  scroll(80);
  fireEvent.press(screen.getByRole('tab', { name: 'Textbooks' }));
  expect(screen.getByRole('tab', { name: 'Textbooks', selected: true })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Search listings' })).toBeOnTheScreen();
});

it('returns from the pushed Saved list', () => {
  mount(<SavedScreen navigation={navigation} />);
  expect(screen.getByText('Chair')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Go back'));
  expect(goBack).toHaveBeenCalled();
});

it('offers guests the Saved sign-in prompt with back navigation', () => {
  mockAuth.isGuest = true;
  mount(<SavedScreen navigation={navigation} />);
  expect(mockSaved).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Sign in'));
  expect(navigate).toHaveBeenCalledWith('SignIn');
  fireEvent.press(screen.getByLabelText('Go back'));
  expect(goBack).toHaveBeenCalled();
});

it('browses every category before searching and removes a category filter', () => {
  mount(<SearchScreen navigation={navigation} />);
  expect(screen.getByPlaceholderText('Search items').props.autoFocus).toBeFalsy();
  expect(screen.queryByLabelText('Close search')).toBeNull();
  expect(mockSearch).not.toHaveBeenCalled();
  for (const name of LISTING_CATEGORIES) expect(screen.getByText(name)).toBeOnTheScreen();
  fireEvent.press(screen.getByText('Sports'));
  expect(mockSearch).toHaveBeenLastCalledWith('', expect.objectContaining({ categories: ['Sports'] }));
  expect(screen.getByText('Chair')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Remove Sports filter'));
  expect(screen.getByText('Browse')).toBeOnTheScreen();
});

it('opts in with the query and filters only after those criteria finish searching', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const subscribe = jest.spyOn(SavedSearchAlertRepository, 'subscribe').mockResolvedValue();
  const empty = { data: { pages: [{ items: [] }] }, isSuccess: true };
  mockSearch.mockReturnValue({ ...empty, isDebouncing: true });
  const view = mount(<SearchScreen navigation={navigation} />);
  fireEvent.press(screen.getByText('Textbooks'));
  fireEvent.changeText(screen.getByLabelText('Search items'), 'CHEM 2213');
  expect(screen.queryByRole('button', { name: 'Notify me about new matches' })).toBeNull();
  expect(subscribe).not.toHaveBeenCalled();

  mockSearch.mockReturnValue({ ...empty, isDebouncing: false });
  view.rerender(<SearchScreen navigation={navigation} />);
  fireEvent.press(screen.getByRole('button', { name: 'Notify me about new matches' }));
  await waitFor(() => expect(alert).toHaveBeenCalledWith('Search saved', expect.any(String), expect.any(Array)));
  expect(subscribe).toHaveBeenCalledWith('CHEM 2213', { categories: ['Textbooks'] });
  alert.mock.calls[0][2]?.[0].onPress?.();
  expect(navigate).toHaveBeenCalledWith('SavedSearchAlerts');
});

it('asks guests to sign in before subscribing to a filtered search', () => {
  mockAuth.isGuest = true;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const subscribe = jest.spyOn(SavedSearchAlertRepository, 'subscribe');
  mockSearch.mockReturnValue({ data: { pages: [{ items: [] }] }, isSuccess: true, isDebouncing: false });
  mount(<SearchScreen navigation={navigation} />);
  fireEvent.press(screen.getByText('Textbooks'));
  fireEvent.press(screen.getByRole('button', { name: 'Notify me about new matches' }));
  expect(alert).toHaveBeenCalledWith('Sign in to save a search', expect.any(String), expect.any(Array));
  expect(subscribe).not.toHaveBeenCalled();
});

it('folds the Search title while scrolling and keeps the input and filters available', () => {
  mount(<SearchScreen navigation={navigation} />);
  const categories = screen.getByTestId('search-category-scroll');
  const scrollTo = (y: number) =>
    fireEvent.scroll(categories, { nativeEvent: { contentOffset: { x: 0, y } } });

  expect(screen.getByRole('header', { name: 'Search' })).toBeOnTheScreen();
  scrollTo(70);
  expect(screen.queryByRole('header', { name: 'Search' })).toBeNull();
  expect(screen.getByLabelText('Search items')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Filters' })).toBeOnTheScreen();
  scrollTo(32);
  expect(screen.queryByRole('header', { name: 'Search' })).toBeNull();
  scrollTo(0);
  expect(screen.getByRole('header', { name: 'Search' })).toBeOnTheScreen();
});

it('lets guests search and clear, and asks for an account to save', () => {
  mockAuth.isGuest = true;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mount(<SearchScreen navigation={navigation} />);
  fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'chair');
  expect(mockSearch).toHaveBeenLastCalledWith('chair', expect.anything());
  fireEvent.press(screen.getByLabelText('Save listing'));
  expect(alert.mock.calls[0][0]).toBe('Sign in to save listings');
  expect(mockSave).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Clear search'));
  expect(screen.getByText('Browse')).toBeOnTheScreen();
});

it('ignores card taps and saves while newer search criteria are debouncing', () => {
  mockSearch.mockReturnValue({ ...results, isDebouncing: true });
  mount(<SearchScreen navigation={navigation} />);
  fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'skates');
  fireEvent.press(screen.getByText('Chair'));
  fireEvent.press(screen.getByLabelText('Save listing'));
  expect(navigate).not.toHaveBeenCalled();
  expect(mockSave).not.toHaveBeenCalled();
  expect(screen.getByText('Searching…')).toBeOnTheScreen();
});

it('applies category, exact price, condition and server-side sort', async () => {
  mount(<SearchScreen navigation={navigation} />);
  fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'chair');
  await act(async () => {});
  for (const label of ['Category', 'Price', 'Condition', 'Sort']) {
    expect(screen.getByRole('button', { name: label })).toBeOnTheScreen();
  }
  fireEvent.press(screen.getByLabelText('Filters'));
  fireEvent.press(screen.getByText('Furniture'));
  fireEvent.changeText(screen.getByLabelText('Minimum price'), '25.50');
  fireEvent.changeText(screen.getByLabelText('Maximum price'), '20');
  expect(screen.getByRole('button', { name: 'Apply filters' })).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText('Maximum price'), '70');
  fireEvent.press(screen.getByText('Good'));
  fireEvent.press(screen.getByText('Price: low to high'));
  fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
  expect(mockSearch).toHaveBeenLastCalledWith('chair', {
    categories: ['Furniture'], priceMin: 25.5, priceMax: 70, condition: 'Good', sort: 'price_asc',
  });
});

it('retains submitted searches and shows category counts on return', async () => {
  await AsyncStorage.clear();
  mockCounts.mockReturnValue({ data: { Furniture: 2 } });
  const first = mount(<SearchScreen navigation={navigation} />);
  expect(screen.getByLabelText('Furniture, 2 items')).toBeOnTheScreen();
  fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'reading chair');
  await act(async () => { fireEvent(screen.getByPlaceholderText('Search items'), 'submitEditing'); });
  first.unmount();

  mount(<SearchScreen navigation={navigation} />);
  await waitFor(() => expect(screen.getByText('Recent searches')).toBeOnTheScreen());
  fireEvent.press(screen.getByRole('button', { name: 'reading chair' }));
  expect(mockSearch).toHaveBeenLastCalledWith('reading chair', expect.anything());
  fireEvent.press(screen.getByLabelText('Clear search'));
  await act(async () => { fireEvent.press(screen.getByLabelText('Clear recent searches')); });
  expect(screen.queryByText('Recent searches')).toBeNull();
});

it('clears only filters on an empty result and offers new inventory below it', async () => {
  mockSearch.mockReturnValue({ data: { pages: [{ items: [] }] } });
  mockDiscovery.mockReturnValue({ data: [item] });
  mount(<SearchScreen navigation={navigation} />);
  fireEvent.press(screen.getByText('Sports'));
  fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'skates');
  expect(screen.getByText('No matching items')).toBeOnTheScreen();
  expect(screen.getByText('New at Western')).toBeOnTheScreen();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Clear filters' })); });
  expect(screen.getByDisplayValue('skates')).toBeOnTheScreen();
  expect(mockSearch).toHaveBeenLastCalledWith('skates', expect.objectContaining({ categories: undefined }));
});

it('starts on All and lets a tab jump straight to its category', () => {
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  expect(screen.getByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
  expect(screen.getAllByRole('tab')).toHaveLength(LISTING_CATEGORIES.length + 1);
  fireEvent.press(screen.getByRole('tab', { name: 'Sports', selected: false }));
  expect(screen.getByRole('tab', { name: 'Sports', selected: true })).toBeOnTheScreen();
  expect(screen.getByRole('tab', { name: 'All', selected: false })).toBeOnTheScreen();
  expect(mockFeed).toHaveBeenCalledWith('Sports');
  expect(mockFeed).not.toHaveBeenCalledWith('Electronics');
});

function pageEvent(page: number) {
  return { nativeEvent: { contentOffset: { x: page * 390, y: 0 }, layoutMeasurement: { width: 390 } } };
}

function swipeTo(page: number) {
  const pager = screen.getByTestId('category-pager');
  fireEvent(pager, 'scrollBeginDrag', pageEvent(0));
  fireEvent(pager, 'momentumScrollEnd', pageEvent(page));
}

it('pages in both directions and only mounts the selected grid and its neighbours', () => {
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  const pages = () => screen.getAllByTestId(/^feed-/, { includeHiddenElements: true });
  expect(pages()).toHaveLength(2);
  expect(screen.getAllByText('Chair')).toHaveLength(1);
  const original = screen.getByTestId('feed-All');
  swipeTo(1);
  expect(screen.getByRole('tab', { name: 'Textbooks', selected: true })).toBeOnTheScreen();
  expect(pages()).toHaveLength(3);
  expect(screen.getByTestId('feed-All', { includeHiddenElements: true })).toBe(original);
  swipeTo(2);
  expect(screen.queryByTestId('feed-All', { includeHiddenElements: true })).toBeNull();
  swipeTo(1);
  expect(screen.getByRole('tab', { name: 'Textbooks', selected: true })).toBeOnTheScreen();
});

it('ignores vertical gestures, refreshes only this page and ignores stale momentum after a tap', () => {
  const refresh = jest.fn();
  mockFeed.mockImplementation(category => ({
    ...results, refreshFirstPage: category ? jest.fn() : refresh,
  }));
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  const grid = screen.getByTestId('feed-All');
  const pager = screen.getByTestId('category-pager');
  fireEvent(grid, 'scrollBeginDrag', pageEvent(0));
  expect(pager.props.scrollEnabled).toBe(false);
  act(() => grid.props.refreshControl.props.onRefresh());
  expect(refresh).toHaveBeenCalledTimes(1);
  fireEvent(grid, 'scrollEndDrag', pageEvent(0));
  expect(pager.props.scrollEnabled).toBe(true);
  fireEvent(pager, 'momentumScrollEnd', pageEvent(1));
  expect(screen.getByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
  fireEvent(pager, 'scrollBeginDrag', pageEvent(0));
  fireEvent.press(screen.getByLabelText('Other'));
  fireEvent(pager, 'momentumScrollEnd', pageEvent(1));
  expect(screen.getByRole('tab', { name: 'Other', selected: true })).toBeOnTheScreen();
});

it.each([true, false])('offers Post in an empty category and respects guest mode (%s)', guest => {
  mockAuth.isGuest = guest;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockFeed.mockReturnValue({ data: { pages: [{ items: [] }] } });
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  fireEvent.press(screen.getByLabelText('Textbooks'));
  expect(screen.getByText('No textbooks yet')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Post'));
  if (guest) {
    expect(alert.mock.calls[0][0]).toBe('Sign in to sell');
    expect(navigate).not.toHaveBeenCalled();
  } else {
    expect(navigate).toHaveBeenCalledWith('CreateListing');
  }
});

it('keeps offline retry scoped to the selected category', () => {
  const refetch = jest.fn();
  mockFeed.mockImplementation(category => category === 'Furniture'
    ? { isError: true, error: new Error('Network request failed'), refetch }
    : results);
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  fireEvent.press(screen.getByLabelText('Furniture'));
  expect(screen.getByText('Check your connection and try again.')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Try again'));
  expect(refetch).toHaveBeenCalledTimes(1);
});

it('applies the direct Home filter entry even with no filters selected', () => {
  mount(<SearchScreen navigation={navigation} request={{ entry: 'filters' }} />);
  expect(screen.getByLabelText('Reset filters')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: 'Show 1 item' }));
  expect(screen.queryByText('Browse')).toBeNull();
  expect(screen.getByText('Chair')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: 'Browse categories' }));
  expect(screen.getByText('Browse')).toBeOnTheScreen();
});

it.each([[320, 2], [820, 3], [1024, 4], [1366, 5]])(
  'uses the live %ipt width with large type and pads short rows to %i columns',
  (width, columns) => {
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 844, scale: 2, fontScale: 2 });
    const checkRows = (count = columns) => {
      for (const list of screen.UNSAFE_getAllByType(FlatList)) {
        expect(list.props.numColumns).toBe(count);
        expect(list.props.data).toHaveLength(count);
        expect(list.props.columnWrapperStyle).toMatchObject({ gap: 12, marginBottom: 24 });
      }
    };

    const home = mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
    checkRows();
    home.unmount();

    const search = mount(<SearchScreen navigation={navigation} />);
    fireEvent.press(screen.getByText('Furniture'));
    checkRows();
    search.unmount();

    const saved = mount(<SavedScreen navigation={navigation} />);
    checkRows();
    saved.unmount();

    const seller = mount(<SellerProfileScreen
      navigation={navigation}
      route={{ key: 'seller', name: 'SellerProfile', params: { seller: mockProfile } }}
    />);
    const profileColumns = gridColumnsFor(Math.min(width, 720));
    checkRows(profileColumns);
    seller.unmount();

    mount(<ProfileScreen navigation={navigation} />);
    checkRows(profileColumns);
    expect(screen.getByText('Chair')).toBeOnTheScreen();
  },
);

it('keeps the loading skeleton in the selected grid and announces its category', () => {
  mockFeed.mockImplementation(category => category === 'Furniture' ? { isLoading: true } : results);
  jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 2 });
  mount(<HomeScreen navigation={navigation} onSearch={openSearch} />);
  fireEvent.press(screen.getByLabelText('Furniture'));
  expect(screen.getByRole('progressbar', { name: 'Loading furniture' })).toBeOnTheScreen();
  expect(screen.queryByText('Chair')).toBeNull();
});

it('closes Filters immediately with Reduce Motion and keeps the selection', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  mount(<SearchScreen navigation={navigation} />);
  fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'chair');
  await act(async () => { fireEvent.press(screen.getByLabelText('Filters')); });
  fireEvent.press(screen.getByText('Good'));
  fireEvent.press(screen.getByText('Show 1 item'));
  expect(screen.queryByLabelText('Reset filters')).toBeNull();
  expect(mockSearch).toHaveBeenLastCalledWith('chair', expect.objectContaining({ condition: 'Good' }));
});

it('shows the real sold count, listing status and profile actions without a save button on my cards', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'dismissedAction' });
  mockSaved.mockReturnValue({ data: [item, { ...item, id: '2', title: 'Bike', status: 'sold', soldFor: 32 }] });
  mount(<ProfileScreen navigation={navigation} />);
  expect(screen.getByRole('header', { name: 'Profile' })).toBeOnTheScreen();
  expect(screen.getByText('Engineering · Year 2')).toBeOnTheScreen();
  expect(screen.getByText('Joined 2026-09-01 · 1 sold')).toBeOnTheScreen();
  expect(screen.getByText('Active · 3h')).toBeOnTheScreen();
  expect(screen.getByText('Sold')).toBeOnTheScreen();
  expect(screen.getByText('$32')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Save listing')).toBeNull();
  fireEvent.press(screen.getByText('Bike'));
  expect(navigate).toHaveBeenCalledWith('ListingDetail', { listingId: '2' });
  for (const [label, route] of [['Settings', 'Settings'], ['Edit profile', 'EditProfile'], ['Manage listings', 'ManageListings']]) {
    fireEvent.press(screen.getByLabelText(label));
    expect(navigate).toHaveBeenLastCalledWith(route);
  }
  await act(async () => { fireEvent.press(screen.getByLabelText('Share profile')); });
  expect(share).toHaveBeenCalledWith({ message: expect.stringContaining('Maya Chen') });
});

it('shows the seller bio, skips missing details and messages about the originating item', () => {
  const seller = { ...mockProfile, bio: 'Moving in April.', program: '', joinedDate: '', verified: false };
  const chat = { partnerId: seller.id, partner: seller, listingId: 'chair', listingTitle: 'Chair' };
  mount(<SellerProfileScreen navigation={navigation}
    route={{ key: 'seller', name: 'SellerProfile', params: { seller, chat } }} />);
  expect(screen.getByText('Moving in April.')).toBeOnTheScreen();
  expect(screen.getByText('Year 2')).toBeOnTheScreen();
  expect(screen.queryByText(/Joined|0 sold/)).toBeNull();
  expect(screen.queryByLabelText('Verified student')).toBeNull();
  fireEvent.press(screen.getByLabelText('Save listing'));
  expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ id: item.id }));
  fireEvent.press(screen.getByLabelText('Message seller'));
  expect(navigate).toHaveBeenCalledWith('Chat', chat);
  fireEvent.press(screen.getByLabelText('Report or block'));
  expect(screen.getByText(/Block Maya/)).toBeOnTheScreen();
});

it('returns to an existing chat from the seller profile', () => {
  mount(<SellerProfileScreen navigation={navigation}
    route={{ key: 'seller', name: 'SellerProfile', params: { seller: mockProfile, fromChat: true } }} />);
  fireEvent.press(screen.getByLabelText('Message seller'));
  expect(goBack).toHaveBeenCalledTimes(1);
  expect(navigate).not.toHaveBeenCalled();
});

it.each(['within an hour', '', '2 days'])('keeps seller details factual with reply time %s', replyTime => {
  const seller = { ...mockProfile, stats: { ...mockProfile.stats, sold: 4, replyTime } };
  mount(<SellerProfileScreen navigation={navigation}
    route={{ key: 'seller', name: 'SellerProfile', params: { seller } }} />);
  expect(screen.getByText('Joined 2026-09-01 · 4 sold')).toBeOnTheScreen();
  expect(screen.queryByText('Fast replier')).toBeNull();
  fireEvent.press(screen.getByLabelText('Verified student'));
  expect(screen.getByText('Verified student')).toBeOnTheScreen();
});
