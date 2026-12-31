import { Alert } from 'react-native';

let mockOwner: string | null = 'member-a';
const mockGetPermission = jest.fn();
const mockRequestPermission = jest.fn();
const mockSync = jest.fn();
const mockStore = new Map<string, string>();
jest.mock('../native', () => ({
  isPushSupported: () => true,
  getPermission: () => mockGetPermission(),
  requestPermission: () => mockRequestPermission(),
}));
jest.mock('../lifecycle', () => ({ pushLifecycle: {
  currentSession: () => mockOwner,
  sync: () => mockSync(),
} }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => { mockStore.set(key, value); },
  },
}));

import { invitePushPermission } from '../invitation';

beforeEach(() => {
  mockOwner = 'member-a';
  mockStore.clear();
  mockGetPermission.mockReset().mockResolvedValue({ status: 'undetermined', canAskAgain: true });
  mockRequestPermission.mockReset().mockResolvedValue({ status: 'granted', canAskAgain: false });
  mockSync.mockReset();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

it('explains once and only requests OS permission after Turn on', async () => {
  await invitePushPermission('message', 'member-a');
  await invitePushPermission('message', 'member-a');
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(mockRequestPermission).not.toHaveBeenCalled();
  const buttons = (Alert.alert as jest.Mock).mock.calls[0][2];
  buttons.find((button: { text: string }) => button.text === 'Turn on').onPress();
  await Promise.resolve();
  expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  expect(mockSync).toHaveBeenCalledTimes(1);
});

it('ignores a completed send from a previous account', async () => {
  mockOwner = 'member-b';
  await invitePushPermission('message', 'member-a');
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockGetPermission).not.toHaveBeenCalled();
});

it('does not prompt a new account from an old explanation button', async () => {
  await invitePushPermission('message', 'member-a');
  const buttons = (Alert.alert as jest.Mock).mock.calls[0][2];
  mockOwner = 'member-b';
  buttons.find((button: { text: string }) => button.text === 'Turn on').onPress();
  expect(mockRequestPermission).not.toHaveBeenCalled();
});

it('skips guests and previously denied permissions', async () => {
  mockOwner = null;
  await invitePushPermission('message');
  mockOwner = 'member-a';
  mockGetPermission.mockResolvedValue({ status: 'denied', canAskAgain: false });
  await invitePushPermission('message', 'member-a');
  expect(Alert.alert).not.toHaveBeenCalled();
});
