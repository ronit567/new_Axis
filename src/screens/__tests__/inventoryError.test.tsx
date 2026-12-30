import { render, fireEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ManageListingsScreen from '../ManageListingsScreen';

const mockRetry = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../hooks/useListings', () => ({
  useMyListings: () => ({ isError: true, error: { code: 'P0001', message: 'Please check back later.' }, refetch: mockRetry }),
  useMarkListingSold: jest.fn(), useDeleteListing: jest.fn(), useRelistListing: jest.fn(),
}));

it('offers retry on a failed inventory read instead of an empty inventory', () => {
  const view = render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <ManageListingsScreen navigation={{} as never} route={{} as never} />
  </SafeAreaProvider>);
  expect(view.queryByText('Post your first listing')).toBeNull();
  expect(view.getByText('Please check back later.')).toBeTruthy();
  fireEvent.press(view.getByText('Try again'));
  expect(mockRetry).toHaveBeenCalled();
});
