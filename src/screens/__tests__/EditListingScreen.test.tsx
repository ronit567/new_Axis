// A background refresh that fails leaves usable data and isError together.
// None of these screens should throw that data, or what was typed, away.
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import EditListingScreen from '../../screens/EditListingScreen';

const mockError = { isError: true, error: { message: 'Network request failed' }, isLoading: false, isPending: false, refetch: jest.fn() };
const mockMine = { id: 'l', title: 'Oak desk', price: 40, status: 'active', category: 'Furniture', views: 0, saves: 0,
  postedAgo: '1d', imageColor: '#eee', imageUrls: [], thumbUrls: [], isFree: false, isTrade: false };
let mockEditState: object = {};
const mockListing = { ...mockMine, condition: 'Good', description: 'old', pickup: '', seller: null, saved: false, badge: null };
const mockIdle = { mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false };
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' }, signOut: jest.fn() }) }));
jest.mock('../../hooks/useListings', () => ({
  useListing: () => ({ ...mockError, data: mockListing, ...mockEditState }),
}));
jest.mock('../../hooks/useListingEdits', () => ({
  photosChanged: () => false,
  useUpdateListing: () => mockIdle,
}));
const metrics = { frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };
const Stack = createNativeStackNavigator<any>();
function open(listing = mockListing as typeof mockListing & { courseCode?: string }) {
  mockEditState = { isError: false, data: listing };
  const nav = createNavigationContainerRef<any>();
  const node = () => (
    <SafeAreaProvider initialMetrics={metrics}>
      <NavigationContainer ref={nav}>
        <Stack.Navigator>
          <Stack.Screen name="Home">{() => null}</Stack.Screen>
          <Stack.Screen name="EditListing">{props => <EditListingScreen {...props as any} />}</Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
  const view = render(node());
  act(() => nav.navigate('EditListing', { listingId: 'l' }));
  fireEvent.changeText(view.getByDisplayValue('old'), 'changed');
  return { view, nav, node };
}

it('keeps the edited description when a background refresh fails', () => {
  const { view, node } = open();
  mockEditState = {};
  view.rerender(node());
  expect(view.queryByDisplayValue('changed')).toBeTruthy();
});

it('asks before discarding changes', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { view, nav } = open();
  fireEvent.press(view.getByLabelText('Close'));
  expect(nav.getCurrentRoute()?.name).toBe('EditListing');
  const discard = alert.mock.calls[0][2]?.find(button => button.text === 'Discard');
  act(() => discard?.onPress?.());
  expect(nav.getCurrentRoute()?.name).toBe('Home');
  alert.mockRestore();
});

it('leaves after saving without prompting again', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { view, nav } = open();
  await act(async () => { fireEvent.press(view.getByLabelText('Save changes')); });
  expect(nav.getCurrentRoute()?.name).toBe('Home');
  expect(alert).not.toHaveBeenCalled();
  alert.mockRestore();
});

it('holds the fields still while a save is running', async () => {
  let finish = () => {};
  mockIdle.mutateAsync.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const { view } = open();
  await act(async () => { fireEvent.press(view.getByLabelText('Save changes')); });
  expect(view.getByDisplayValue('changed', { includeHiddenElements: true })).toBeDisabled();
  await act(async () => finish());
});

it('shows a friendly edit error', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  alert.mockClear();
  const { view } = open();
  mockIdle.mutateAsync.mockRejectedValueOnce(new Error('internal storage details'));
  await act(async () => { fireEvent.press(view.getByLabelText('Save changes')); });
  expect(alert.mock.calls[0][1]).not.toContain('internal storage details');
  expect(alert.mock.calls[0][1]).toMatch(/try again/i);
  alert.mockRestore();
});

it('saves a course code and other textbook changes in one update', async () => {
  mockIdle.mutateAsync.mockClear();
  const { view } = open({ ...mockListing, category: 'Textbooks', courseCode: 'CHEM 2213' });
  fireEvent.changeText(view.getByLabelText('Course code (optional)'), 'chem-2214');
  await act(async () => { fireEvent.press(view.getByLabelText('Save changes')); });
  expect(mockIdle.mutateAsync).toHaveBeenCalledTimes(1);
  expect(mockIdle.mutateAsync).toHaveBeenCalledWith({
    listingId: 'l', patch: { description: 'changed', course_code: 'CHEM 2214' },
  });
});

it('can edit a legacy textbook row before the course column is available', async () => {
  mockIdle.mutateAsync.mockClear();
  const { view } = open({ ...mockListing, category: 'Textbooks' });
  expect(view.queryByLabelText('Course code (optional)')).toBeNull();
  await act(async () => { fireEvent.press(view.getByLabelText('Save changes')); });
  expect(mockIdle.mutateAsync).toHaveBeenCalledWith({
    listingId: 'l', patch: { description: 'changed' },
  });
});
