import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { fetchReleaseControls } from '../../repositories/ReleaseControlsRepository';
import ReleaseControlsGate from '../ReleaseControlsGate';

jest.mock('expo-application', () => ({ nativeApplicationVersion: '1.1.0' }));
jest.mock('../../repositories/ReleaseControlsRepository', () => ({
  fetchReleaseControls: jest.fn(),
}));

const fetchControls = jest.mocked(fetchReleaseControls);

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider initialMetrics={{
        frame: { x: 0, y: 0, width: 400, height: 800 },
        insets: { top: 0, bottom: 0, left: 0, right: 0 },
      }}>
        <ReleaseControlsGate>
          <Text>Axis home</Text>
        </ReleaseControlsGate>
      </SafeAreaProvider>
    </QueryClientProvider>,
  );
  return client;
}

it('starts the app while release controls are pending or unavailable', async () => {
  fetchControls.mockResolvedValueOnce(null);
  const client = renderApp();
  expect(screen.getByText('Axis home')).toBeTruthy();
  await waitFor(() => expect(client.getQueryData(['releaseControls'])).toBeNull());
  expect(screen.getByText('Axis home')).toBeTruthy();
});

it('shows the store update screen when the available minimum exceeds the native version', async () => {
  fetchControls.mockResolvedValueOnce({
    minimum_version: '1.2.0',
    signup_paused: false,
    posting_paused: false,
    messaging_paused: false,
    paused_categories: [],
  });
  renderApp();
  expect(await screen.findByText(/Version 1\.2\.0 or later is required/)).toBeTruthy();
  expect(screen.queryByText('Axis home')).toBeNull();
});
