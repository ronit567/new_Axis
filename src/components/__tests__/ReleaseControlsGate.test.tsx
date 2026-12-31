import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking, Platform, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { fetchReleaseControls } from '../../repositories/ReleaseControlsRepository';
import ReleaseControlsGate from '../ReleaseControlsGate';

jest.mock('expo-application', () => ({ nativeApplicationVersion: '1.1.0' }));
jest.mock('../../repositories/ReleaseControlsRepository', () => ({
  fetchReleaseControls: jest.fn(),
}));

const fetchControls = jest.mocked(fetchReleaseControls);

function renderApp() {
  render(
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 400, height: 800 },
      insets: { top: 0, bottom: 0, left: 0, right: 0 },
    }}>
      <ReleaseControlsGate>
        <Text>Axis home</Text>
      </ReleaseControlsGate>
    </SafeAreaProvider>,
  );
}

it('waits for the first check, then opens when controls are unavailable', async () => {
  fetchControls.mockResolvedValueOnce(null);
  renderApp();
  expect(screen.queryByText('Axis home')).toBeNull();
  expect(await screen.findByText('Axis home')).toBeTruthy();
});

it('keeps an available minimum during a refresh outage and opens after it is lowered', async () => {
  const published = {
    minimum_version: '1.2.0',
    signup_paused: false,
    posting_paused: false,
    messaging_paused: false,
    paused_categories: [],
  };
  fetchControls.mockResolvedValueOnce(published)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...published, minimum_version: '1.1.0' });
  renderApp();
  expect(await screen.findByText(/Version 1\.2\.0 or later is required/)).toBeTruthy();
  expect(screen.queryByText('Axis home')).toBeNull();
  if (Platform.OS === 'ios') {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    fireEvent.press(screen.getByText('Open App Store'));
    expect(open).toHaveBeenCalledWith(expect.stringContaining('id6814599468'));
    open.mockRestore();
  }

  fireEvent.press(screen.getByText('Try again'));
  await waitFor(() => expect(fetchControls).toHaveBeenCalledTimes(3));
  expect(screen.queryByText('Axis home')).toBeNull();

  fireEvent.press(screen.getByText('Try again'));
  expect(await screen.findByText('Axis home')).toBeTruthy();
});
