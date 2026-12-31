import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { queryClient } from '../../providers/QueryProvider';
import App from '../../../App';
import { navigationRef } from '../../lib/navigation';

afterEach(() => { queryClient.clear(); jest.restoreAllMocks(); });
const mockVerify = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () =>
  ({ default: require('@react-native-async-storage/async-storage/jest/async-storage-mock') }));

let mockStored: string | null;
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  addPushTokenListener: () => ({ remove: jest.fn() }),
  addNotificationResponseReceivedListener: () => ({ remove: jest.fn() }),
  getLastNotificationResponse: () => null,
}));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => mockStored,
  setItemAsync: async (_key: string, value: string) => { mockStored = value; },
  deleteItemAsync: async () => { mockStored = null; },
}));
jest.mock('../../lib/supabase', () => ({
  supabase: { auth: {
    getSession: async () => ({ data: { session: null }, error: null }),
    verifyOtp: () => mockVerify(),
    signUp: async () => ({ data: { session: null, user: { identities: [{}] } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: jest.fn() } } }),
  } },
}));
jest.mock('@expo-google-fonts/dm-sans', () => ({ useFonts: () => [true] }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: async () => {}, hideAsync: async () => {} }));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const email = 'alex@uwo.ca';
const name = 'Alex';
const password = 'Example123';

async function openSignup(restarted = false) {
  mockStored = restarted ? JSON.stringify({ email, fullName: name }) : null;
  const view = render(<App />);
  if (!restarted) {
    fireEvent.press(await view.findByText('Create account'));
    fireEvent.changeText(view.getByPlaceholderText('First and last name'), name);
    fireEvent.changeText(view.getByPlaceholderText('userid@uwo.ca'), email);
    fireEvent.changeText(view.getByPlaceholderText('Create a password'), password);
    fireEvent.changeText(view.getByPlaceholderText('Re-enter your password'), password);
    fireEvent.press(view.getByLabelText('I am at least 16 and agree to the Terms, Privacy Policy and Community Guidelines'));
    fireEvent.press(view.getByLabelText('Continue'));
  }
  await view.findByText('Change it');
  return view;
}

it.each([true, false])('returns to the sign-up form to correct an address (restarted %p)', async restarted => {
  const view = await openSignup(restarted);
  const change = view.getByText('Change it');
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

it.each([
  ['otp_expired', true], ['otp_used', true], ['otp_expired', false],
] as const)('offers recovery for %s only after a lost reply (%p)', async (code, lost) => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = await openSignup();
  fireEvent.changeText(await view.findByLabelText('Six-digit verification code'), '123456');
  const submit = () => act(async () => { fireEvent.press(view.getByLabelText('Verify & continue')); });
  if (lost) {
    mockVerify.mockResolvedValueOnce({ error: { name: 'AuthRetryableFetchError', status: 0, message: 'Network request failed' } });
    await submit();
    expect(alert.mock.calls[0][1]).toMatch(/connection/i);
    alert.mockClear();
  }
  mockVerify.mockResolvedValueOnce({ error: { code, message: 'Code has expired' } });
  await submit();
  const [, explanation, buttons] = alert.mock.calls[0];
  const recover = buttons?.find(button => button.text === 'Forgot password');
  if (!lost) {
    expect(recover).toBeUndefined();
    expect(explanation).toBe('Code has expired');
    return;
  }
  expect(explanation).toMatch(/may already be confirmed/);
  expect(recover).toBeDefined();
  await act(async () => { recover?.onPress?.(); });
  await waitFor(() => expect(navigationRef.getCurrentRoute()?.name).toBe('ForgotPassword'));
  expect(view.getByDisplayValue(email)).toBeTruthy();
  expect(mockStored).toBeNull();
  expect(JSON.stringify(navigationRef.getRootState())).not.toContain(password);
});
