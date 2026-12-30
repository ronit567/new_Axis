// The real screen, draft store and form inside a real navigator.
import { Alert, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import CreateListingScreen from '../../screens/CreateListingScreen';
import { ListingRepository } from '../../repositories/ListingRepository';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = require('@react-native-async-storage/async-storage/jest/async-storage-mock');
  return { __esModule: true, default: store };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => require('crypto').randomUUID() }));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireNativeModule: () => ({
  documentDirectory: 'file:///docs/', copyAsync: async () => {}, makeDirectoryAsync: async () => {}, deleteAsync: async () => {},
}) }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../repositories/ListingRepository', () => ({ ListingRepository: { create: jest.fn(), findOwned: jest.fn(async () => null) } }));
jest.mock('../../repositories/StorageRepository', () => ({ StorageRepository: {
  uploadListingImageAdditions: jest.fn(async () => ({ urls: ['u'], thumbUrls: ['t'], paths: [] })) } }));

const Stack = createNativeStackNavigator<any>();
const metrics = { frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };
async function open(label = 'Post listing') {
  const nav = createNavigationContainerRef<any>();
  const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  const view = render(<QueryClientProvider client={client}><SafeAreaProvider initialMetrics={metrics}>
    <NavigationContainer ref={nav}><Stack.Navigator>
      <Stack.Screen name="Home">{() => <Text>home</Text>}</Stack.Screen>
      <Stack.Screen name="CreateListing" component={CreateListingScreen as any} />
    </Stack.Navigator></NavigationContainer></SafeAreaProvider></QueryClientProvider>);
  await act(async () => { nav.navigate('CreateListing'); });
  await waitFor(() => view.getByLabelText(label));
  return { nav, view };
}
const where = (nav: any) => nav.getCurrentRoute().name;
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
const choose = async (label: string) => act(async () => {
  alert.mock.calls[alert.mock.calls.length - 1][2]!.find(b => b.text === label)!.onPress!();
});
const type = async (view: any, text: string) => act(async () => {
  fireEvent.changeText(view.getByPlaceholderText('What are you selling?'), text);
});
beforeEach(async () => { alert.mockClear(); await AsyncStorage.clear(); });

it('leaves freely when untouched, asks when changed, and brings a kept draft back', async () => {
  const one = await open();
  await act(async () => { fireEvent.press(one.view.getByLabelText('Close')); });
  expect(where(one.nav)).toBe('Home');
  await act(async () => { one.nav.navigate('CreateListing'); });
  await waitFor(() => one.view.getByLabelText('Post listing'));
  await type(one.view, 'Desk');
  await act(async () => { fireEvent.press(one.view.getByLabelText('Close')); });
  expect(where(one.nav)).toBe('CreateListing');
  await choose('Keep draft');
  expect(where(one.nav)).toBe('Home');
  one.view.unmount();
  const two = await open();
  expect(two.view.getByDisplayValue('Desk')).toBeTruthy();
  await act(async () => { fireEvent.press(two.view.getByLabelText('Close')); });
  await choose('Discard');
  expect(where(two.nav)).toBe('Home');
  two.view.unmount();
  const three = await open();
  expect(three.view.queryByDisplayValue('Desk')).toBeNull();
  three.view.unmount();
});

it('posts once on a double tap, leaves without asking, and forgets the draft', async () => {
  await AsyncStorage.setItem('listing-draft:me', JSON.stringify({ id: 'd1', initial: {
    title: 'Desk', price: '1,250', photos: [{ uri: 'file:///old/listing-d1/a.jpg', mimeType: null, isLocal: true }] } }));
  let finish!: (row: unknown) => void;
  (ListingRepository.create as jest.Mock).mockReturnValue(new Promise(r => { finish = r; }));
  const { nav, view } = await open();
  await act(async () => {
    const button = view.getByLabelText('Post listing');
    fireEvent.press(button); fireEvent.press(button);
  });
  await waitFor(() => expect(ListingRepository.create).toHaveBeenCalledTimes(1));
  expect((ListingRepository.create as jest.Mock).mock.calls[0]).toMatchObject(['me', 'd1', { price: 1250, title: 'Desk' }]);
  await act(async () => { fireEvent.press(view.getByLabelText('Close')); });
  expect(where(nav)).toBe('CreateListing');
  await act(async () => { finish({ id: 'd1' }); });
  expect(where(nav)).toBe('Home');
  expect(alert).not.toHaveBeenCalled();
  expect(await AsyncStorage.getAllKeys()).toEqual([]);
  view.unmount();
});

it('can close the screen if the draft cannot be loaded', async () => {
  (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('offline'));
  const { nav, view } = await open('Try again');
  fireEvent.press(view.getByLabelText('Close'));
  expect(where(nav)).toBe('Home');
});
