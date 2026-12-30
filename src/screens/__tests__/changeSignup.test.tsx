import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { queryClient } from '../../providers/QueryProvider';
import App from '../../../App';
import { navigationRef } from '../../lib/navigation';

afterEach(() => queryClient.clear());

jest.mock('@react-native-async-storage/async-storage', () =>
  ({ default: require('@react-native-async-storage/async-storage/jest/async-storage-mock') }));

let mockStored: string | null;
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => mockStored,
  setItemAsync: async (_key: string, value: string) => { mockStored = value; },
  deleteItemAsync: async () => { mockStored = null; },
}));
jest.mock('../../lib/supabase', () => ({
  supabase: { auth: {
    getSession: async () => ({ data: { session: null }, error: null }),
    signUp: async () => ({ data: { session: null, user: { identities: [{}] } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: jest.fn() } } }),
  } },
}));
jest.mock('@expo-google-fonts/dm-sans', () => ({ useFonts: () => [true] }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: async () => {}, hideAsync: async () => {} }));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

it.each([true, false])('returns to the sign-up form to correct an address (restarted %p)', async restarted => {
  const email = 'alex@uwo.ca';
  const name = 'Alex';
  const password = 'Example123';
  mockStored = restarted ? JSON.stringify({ email, fullName: name }) : null;
  const view = render(<App />);
  if (!restarted) {
    fireEvent.press(await view.findByText('Create account'));
    fireEvent.changeText(view.getByPlaceholderText('Ronit Sharma'), name);
    fireEvent.changeText(view.getByPlaceholderText('rsharma42@uwo.ca'), email);
    fireEvent.changeText(view.getByPlaceholderText('Create a password'), password);
    fireEvent.changeText(view.getByPlaceholderText('Re-enter your password'), password);
    fireEvent.press(view.getByLabelText('I agree to the Terms, Privacy Policy and Community Guidelines'));
    fireEvent.press(view.getByLabelText('Continue'));
  }
  const change = await view.findByText('Change it');
  await act(async () => { fireEvent.press(change); });
  await waitFor(() => expect(navigationRef.getCurrentRoute()?.name).toBe('CreateAccount'));
  expect(view.getByDisplayValue(email)).toBeTruthy();
  expect(view.getByDisplayValue(name)).toBeTruthy();
  expect(view.getByPlaceholderText('Create a password').props.value).toBe(restarted ? '' : password);
  expect(JSON.stringify(navigationRef.getRootState())).not.toContain(password);
  expect(mockStored).toBeNull();
  fireEvent.press(view.getByLabelText('Back'));
  expect(navigationRef.getCurrentRoute()?.name).toBe('Welcome');
});
