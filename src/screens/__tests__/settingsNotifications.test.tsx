import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import SettingsScreen from '../SettingsScreen';

// Settings > Notifications renders from the push settings hook alone; the hook
// (and the native permission APIs behind it) are faked so each OS permission
// state can be shown directly.

jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ signOut: jest.fn() }),
}));
jest.mock('../../hooks/useProfile', () => ({
  useDeleteAccount: () => ({ isPending: false, mutateAsync: jest.fn() }),
}));

const mockPush = {
  supported: true,
  permission: null as null | { status: string; canAskAgain: boolean },
  messagesEnabled: true as boolean | undefined,
  savedListingsEnabled: false,
  setSavedListingsEnabled: jest.fn(() => Promise.resolve(true)),
  preferenceLoading: false,
  preferenceError: false,
  retryPreference: jest.fn(),
  setMessagesEnabled: jest.fn(() => Promise.resolve(true)),
  savingPreference: false,
  requestEnable: jest.fn(() => Promise.resolve({ status: 'granted', canAskAgain: true })),
  openSystemSettings: jest.fn(() => Promise.resolve()),
};
jest.mock('../../hooks/usePushNotifications', () => ({
  usePushSettings: () => mockPush,
}));

const navigation = { navigate: jest.fn(), goBack: jest.fn() } as never;

function renderSettings() {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, left: 0, right: 0, bottom: 34 },
      }}
    >
      <SettingsScreen navigation={navigation} route={{} as never} />
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPush.supported = true;
  mockPush.permission = null;
  mockPush.messagesEnabled = true;
  mockPush.preferenceError = false;
});

describe('Settings > Notifications', () => {
  it('explains before showing the OS prompt, and only prompts on Continue', () => {
    mockPush.permission = { status: 'undetermined', canAskAgain: true };
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    renderSettings();

    fireEvent.press(screen.getByText('Turn on notifications'));
    expect(mockPush.requestEnable).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, body, buttons] = alert.mock.calls[0];
    expect(title).toBe('Turn on notifications?');
    expect(body).toMatch(/previews keep names, message text and listing details private/i);

    const continueButton = (buttons as { text: string; onPress?: () => void }[]).find(
      (b) => b.text === 'Continue',
    );
    continueButton?.onPress?.();
    expect(mockPush.requestEnable).toHaveBeenCalledTimes(1);
  });

  it('shows the OS-denied state with a way into system Settings', () => {
    mockPush.permission = { status: 'denied', canAskAgain: false };
    renderSettings();
    expect(screen.getByText('Notifications are off')).toBeOnTheScreen();
    expect(screen.getByText(/turned off in your device settings/)).toBeOnTheScreen();
    fireEvent.press(screen.getByText('Notifications are off'));
    expect(mockPush.openSystemSettings).toHaveBeenCalledTimes(1);
    expect(mockPush.requestEnable).not.toHaveBeenCalled();
  });

  it('allows separate opt-in for updates to saved listings', () => {
    mockPush.permission = { status: 'granted', canAskAgain: true };
    renderSettings();
    fireEvent(screen.getByLabelText('Saved listing updates'), 'valueChange', true);
    expect(mockPush.setSavedListingsEnabled).toHaveBeenCalledWith(true);
    expect(mockPush.setMessagesEnabled).not.toHaveBeenCalled();
  });

  it('when allowed, the message switch saves the preference to the server', () => {
    mockPush.permission = { status: 'granted', canAskAgain: true };
    renderSettings();
    const toggle = screen.getByLabelText('Message notifications');
    fireEvent(toggle, 'valueChange', false);
    expect(mockPush.setMessagesEnabled).toHaveBeenCalledWith(false);
  });

  it('opens saved search alerts even when device push is unavailable', () => {
    mockPush.supported = false;
    renderSettings();
    fireEvent.press(screen.getByText('Saved search alerts'));
    expect(navigation['navigate']).toHaveBeenCalledWith('SavedSearchAlerts');
  });

  it('says so on a device that cannot receive notifications', () => {
    mockPush.supported = false;
    renderSettings();
    expect(screen.getByText('Not available here')).toBeOnTheScreen();
  });
});
