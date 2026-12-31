import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import SettingsScreen from '../SettingsScreen';

const mockDelete = jest.fn();
const mockSignOut = jest.fn();
const navigate = jest.fn();
jest.mock('../../hooks/usePushNotifications', () => ({ usePushSettings: () => ({ supported: false }) }));
jest.mock('../../lib/push/invitation', () => ({ PUSH_EXPLANATION: {} }));

jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ signOut: mockSignOut }) }));
jest.mock('../../hooks/useProfile', () => ({ useDeleteAccount: () => ({ mutateAsync: mockDelete }) }));

beforeEach(() => {
  jest.clearAllMocks();
  render(<SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 375, height: 812 }, insets: { top: 44, bottom: 34, left: 0, right: 0 },
  }}>
    <SettingsScreen navigation={{ navigate } as never} route={{} as never} />
  </SafeAreaProvider>);
});

it('keeps the account and legal links reachable under section headings', () => {
  expect(screen.getByRole('header', { name: 'Account' })).toBeOnTheScreen();
  for (const [label, page] of [
    ['Edit profile', 'EditProfile'], ['Change password', 'ForgotPassword'], ['Blocked users', 'BlockedUsers'],
    ['Privacy policy', 'PrivacyPolicy'], ['Terms of service', 'TermsOfService'],
    ['Community guidelines', 'CommunityGuidelines'],
  ]) {
    fireEvent.press(screen.getByText(label));
    expect(navigate).toHaveBeenLastCalledWith(page);
  }
  fireEvent.press(screen.getByText('Log out'));
  expect(mockSignOut).toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
});

it('requires exact confirmation again after cancelling deletion', async () => {
  const open = () => fireEvent.press(screen.getByText('Delete account'));
  const type = (text: string) => fireEvent.changeText(screen.getByPlaceholderText('DELETE'), text);
  const confirm = () => screen.getByText('Permanently delete account');
  open();
  type('delete');
  expect(confirm()).toBeDisabled();
  type('DELETE');
  expect(confirm()).toBeEnabled();
  fireEvent.press(screen.getByText('Cancel'));
  open();
  expect(confirm()).toBeDisabled();
  expect(mockDelete).not.toHaveBeenCalled();
  type('DELETE');
  await act(async () => { fireEvent.press(confirm()); });
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(screen.queryByPlaceholderText('DELETE')).toBeNull();
});
