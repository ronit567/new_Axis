import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { LISTING_CATEGORIES } from '../../constants/categories';
import HomeScreen from '../HomeScreen';
import SavedScreen from '../SavedScreen';
import SearchScreen from '../SearchScreen';

const mockAuth = { isGuest: false };
const mockSearch = jest.fn();
const mockFeed = jest.fn();
const mockSaved = jest.fn();
const mockSave = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../hooks/useProfile', () => ({
  useCurrentProfile: () => ({ data: { name: 'Maya Chen' } }),
}));
jest.mock('../../hooks/useNotifications', () => ({
  useUnreadNotificationCount: () => ({ data: 2 }),
}));
jest.mock('../../hooks/useListings', () => ({
  useListings: (category?: string) => mockFeed(category),
  useSearchListings: (...args: unknown[]) => mockSearch(...args),
}));
jest.mock('../../hooks/useSavedListings', () => ({
  useSavedListings: () => mockSaved(),
  useToggleSaved: () => ({ mutate: mockSave }),
}));

const navigate = jest.fn();
const goBack = jest.fn();
const navigation = { navigate, goBack } as never;
const item = { id: '1', title: 'Chair', price: 45, thumbUrls: [], status: 'active' };
const results = { data: { pages: [{ items: [item] }] } };

function mount(ui: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={{
      frame: { width: 390, height: 844, x: 0, y: 0 },
      insets: { top: 54, bottom: 34, left: 0, right: 0 },
    }}>
      {ui}
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.isGuest = false;
  mockFeed.mockReturnValue(results);
  mockSearch.mockReturnValue(results);
  mockSaved.mockReturnValue({ data: [item] });
});

afterEach(() => jest.restoreAllMocks());

it('opens Saved and notifications from the greeting', () => {
  mount(<HomeScreen navigation={navigation} />);
  expect(screen.getByText('Hi, Maya')).toBeOnTheScreen();
  expect(screen.getByText('Western University, London')).toBeOnTheScreen();
  expect(screen.queryByText('For you')).toBeNull();
  expect(screen.queryByLabelText('Search listings')).toBeNull();
  fireEvent.press(screen.getByLabelText('Saved'));
  expect(navigate).toHaveBeenCalledWith('Saved');
  fireEvent.press(screen.getByLabelText('Notifications, 2 unread'));
  expect(navigate).toHaveBeenCalledWith('Notifications');
});

it('shows only Sign in beside the guest greeting', () => {
  mockAuth.isGuest = true;
  mount(<HomeScreen navigation={navigation} />);
  expect(screen.getByText('Hi there')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Saved')).toBeNull();
  expect(screen.queryByLabelText(/Notifications/)).toBeNull();
  fireEvent.press(screen.getByText('Sign in'));
  expect(navigate).toHaveBeenCalledWith('SignIn');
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

it('keeps the category, price and condition controls connected to search', () => {
  mount(<SearchScreen navigation={navigation} />);
  fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'chair');
  fireEvent.press(screen.getByLabelText('Filters'));
  fireEvent.press(screen.getByText('Furniture'));
  fireEvent.press(screen.getByLabelText('Decrease maximum price'));
  fireEvent.press(screen.getByText('Good'));
  expect(mockSearch).toHaveBeenLastCalledWith('chair', {
    categories: ['Furniture'], priceMax: 490, condition: 'Good',
  });
  fireEvent.press(screen.getByLabelText('Reset filters'));
  expect(mockSearch).toHaveBeenLastCalledWith('chair', {
    categories: undefined, priceMax: undefined, condition: undefined,
  });
});

it('starts on All and lets a tab jump straight to its category', () => {
  mount(<HomeScreen navigation={navigation} />);
  expect(screen.getByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
  expect(screen.getAllByRole('tab')).toHaveLength(LISTING_CATEGORIES.length + 1);
  fireEvent.press(screen.getByRole('tab', { name: 'Sports', selected: false }));
  expect(screen.getByRole('tab', { name: 'Sports', selected: true })).toBeOnTheScreen();
  expect(screen.getByRole('tab', { name: 'All', selected: false })).toBeOnTheScreen();
  expect(mockFeed).toHaveBeenCalledWith('Sports');
  expect(mockFeed).not.toHaveBeenCalledWith('Electronics');
});
