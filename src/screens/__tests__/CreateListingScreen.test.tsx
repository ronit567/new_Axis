// The real screen, draft store and form inside a real navigator.
import { ImageManipulator } from 'expo-image-manipulator';
import PhotoCropModal from '../../components/listing/PhotoCropModal';
import { Alert, PanResponder, ScrollView, Text, TextInput, View } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import CreateListingScreen from '../../screens/CreateListingScreen';
import { StorageRepository } from '../../repositories/StorageRepository';
import { ListingRepository } from '../../repositories/ListingRepository';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = require('@react-native-async-storage/async-storage/jest/async-storage-mock');
  return { __esModule: true, default: store };
});
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: () => require('crypto').randomUUID() }));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireNativeModule: () => ({
  documentDirectory: 'file:///docs/', copyAsync: async () => {}, makeDirectoryAsync: async () => {}, deleteAsync: async () => {},
}) }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../repositories/ListingRepository', () => ({ ListingRepository: { create: jest.fn(), updateListing: jest.fn(), findOwned: jest.fn(async () => null), supportsCourseCode: jest.fn() } }));
jest.mock('../../repositories/StorageRepository', () => ({ StorageRepository: {
  removeDraftImages: jest.fn(),
  uploadListingImageAdditions: jest.fn(async () => ({ urls: ['u'], thumbUrls: ['t'], paths: [] })) } }));

const Stack = createNativeStackNavigator<any>();
const metrics = { frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };
async function open(label = 'Post listing') {
  const nav = createNavigationContainerRef<any>();
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } });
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
beforeEach(async () => {
  jest.clearAllMocks();
  (ListingRepository.supportsCourseCode as jest.Mock).mockResolvedValue(true);
  await AsyncStorage.clear();
});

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

it('restores a textbook course from draft and posts its canonical spelling', async () => {
  await AsyncStorage.setItem('listing-draft:me', JSON.stringify({ id: 'd1', initial: {
    title: 'Textbook', category: 'Textbooks', price: '45', courseCode: 'chem-2213a',
    photos: [{ uri: 'file:///old/listing-d1/a.jpg', mimeType: null, isLocal: true }],
  } }));
  (ListingRepository.create as jest.Mock).mockResolvedValueOnce({ id: 'd1' });
  const { nav, view } = await open();
  const field = await view.findByLabelText('Course code (optional)');
  expect(field.props.value).toBe('chem-2213a');
  fireEvent.changeText(field, 'chem');
  expect(view.getByLabelText('Post listing')).toBeDisabled();
  fireEvent.changeText(field, 'chem-2213a');
  await act(async () => { fireEvent.press(view.getByLabelText('Post listing')); });
  expect(ListingRepository.create).toHaveBeenCalledWith('me', 'd1', expect.objectContaining({ course_code: 'CHEM 2213A' }));
  expect(where(nav)).toBe('Home');
});

it('can post a textbook before the course column is available', async () => {
  (ListingRepository.supportsCourseCode as jest.Mock).mockResolvedValue(false);
  await AsyncStorage.setItem('listing-draft:me', JSON.stringify({ id: 'd1', initial: {
    title: 'Textbook', category: 'Textbooks', price: '45',
    photos: [{ uri: 'file:///old/listing-d1/a.jpg', mimeType: null, isLocal: true }],
  } }));
  (ListingRepository.create as jest.Mock).mockResolvedValueOnce({ id: 'd1' });
  const { view } = await open();
  expect(view.queryByLabelText('Course code (optional)')).toBeNull();
  await act(async () => { fireEvent.press(view.getByLabelText('Post listing')); });
  expect((ListingRepository.create as jest.Mock).mock.calls[0][2]).not.toHaveProperty('course_code');
});

it('can close the screen if the draft cannot be loaded', async () => {
  (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('offline'));
  const { nav, view } = await open('Try again');
  fireEvent.press(view.getByLabelText('Close'));
  expect(where(nav)).toBe('Home');
});

async function savedPost() {
  const uri = 'file:///docs/listing-d1/a.jpg';
  await AsyncStorage.setItem('listing-draft:me', JSON.stringify({ id: 'd1', initial: {
    title: 'Desk', price: '40', photos: [{ uri, mimeType: null, isLocal: true }],
  } }));
  await AsyncStorage.setItem('listing-upload:me:d1', JSON.stringify({
    sources: [uri], urls: ['u'], thumbUrls: ['t'], paths: [],
  }));
  (ListingRepository.findOwned as jest.Mock).mockResolvedValue({
    id: 'd1', title: 'Desk', price: 40, image_urls: ['u'], thumb_urls: ['t'],
  });
}

it('starts fresh when an earlier draft is already published', async () => {
  await savedPost();
  const { view } = await open();
  expect(view.queryByDisplayValue('Desk')).toBeNull();
  expect(ListingRepository.findOwned).toHaveBeenCalledWith('me', 'd1');
  expect(await AsyncStorage.getAllKeys()).toEqual([]);
  await type(view, 'Bike');
  const saved = JSON.parse((await AsyncStorage.getItem('listing-draft:me'))!);
  expect(saved.id).not.toBe('d1');
});

it('rechecks an offline draft before posting without replacing the live item', async () => {
  await savedPost();
  (ListingRepository.findOwned as jest.Mock).mockRejectedValueOnce(new Error('Network request failed'));
  const { view } = await open();
  expect(view.getByDisplayValue('Desk')).toBeTruthy();
  await type(view, 'Bike');
  await act(async () => { fireEvent.press(view.getByLabelText('Post listing')); });
  expect(ListingRepository.findOwned).toHaveBeenCalledTimes(2);
  expect(ListingRepository.updateListing).not.toHaveBeenCalled();
  expect(ListingRepository.create).not.toHaveBeenCalled();
  expect(view.getByDisplayValue('Bike')).toBeTruthy();
  const saved = JSON.parse((await AsyncStorage.getItem('listing-draft:me'))!);
  expect(saved.id).not.toBe('d1');
  expect(saved.initial.title).toBe('Bike');
});

it('uses a friendly message if the device cannot crop a photo', async () => {
  const gestures = jest.spyOn(PanResponder, 'create');
  const crop = jest.spyOn(ImageManipulator, 'manipulate').mockImplementation(() => {
    throw new Error('internal file path');
  });
  const view = render(<SafeAreaProvider initialMetrics={metrics}>
    <PhotoCropModal visible photo={{ uri: 'file://photo', width: 300, height: 300 }}
      onCancel={jest.fn()} onDone={jest.fn()} />
  </SafeAreaProvider>);
  const workspace = view.UNSAFE_getAllByType(View).find(node => node.props.onLayout)!;
  fireEvent(workspace, 'layout', { nativeEvent: { layout: { width: 300, height: 300 } } });
  const corner = gestures.mock.calls[1][0];
  act(() => {
    corner.onPanResponderGrant?.({} as never, {} as never);
    corner.onPanResponderMove?.({} as never, { dx: 20, dy: 20 } as never);
  });
  await act(async () => { fireEvent.press(view.getByLabelText('Done cropping')); });
  expect(crop).toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith("Couldn't crop photo", expect.stringMatching(/try again/i));
  crop.mockRestore();
  gestures.mockRestore();
});

it('locks the form from the start of the draft check and unlocks after failure', async () => {
  await savedPost();
  let fail!: (reason: Error) => void;
  (ListingRepository.findOwned as jest.Mock)
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  const { view } = await open();
  await act(async () => { fireEvent.press(view.getByLabelText('Post listing')); });
  expect(ListingRepository.create).not.toHaveBeenCalled();
  expect(view.getByLabelText('Post listing')).toBeDisabled();
  for (const field of view.UNSAFE_getAllByType(TextInput)) expect(field.props.editable).toBe(false);
  for (const label of ['Pickup, Choose', 'Category, Electronics', 'Condition, Like new', 'Add photo']) {
    expect(view.getByLabelText(label, { includeHiddenElements: true })).toBeDisabled();
  }
  const title = view.getByDisplayValue('Desk', { includeHiddenElements: true });
  fireEvent.changeText(title, 'Changed');
  expect(title.props.value).toBe('Desk');
  await act(async () => { fail(new Error('offline')); });
  expect(view.getByLabelText('Post listing')).toBeEnabled();
  await type(view, 'Changed');
  expect(view.getByDisplayValue('Changed')).toBeTruthy();
});

it('keeps a new cover first in the draft, crops the selected photo and restores Add photo below the limit', async () => {
  const photos = Array.from({ length: 8 }, (_, i) => {
    const uri = `file:///docs/listing-d1/${i}.jpg`;
    return { uri, mimeType: null, isLocal: true, original: { uri, width: 400, height: 300 } };
  });
  await AsyncStorage.setItem('listing-draft:me', JSON.stringify({ id: 'd1', initial: { photos } }));
  const { view } = await open();
  expect(view.queryByLabelText('Add photo')).toBeNull();
  fireEvent.press(view.getByLabelText('Photo 2 of 8'));
  await act(async () => { fireEvent.press(view.getByLabelText('Move photo 2 earlier')); });
  const saved = JSON.parse((await AsyncStorage.getItem('listing-draft:me'))!);
  expect(saved.initial.photos).toEqual([photos[1], photos[0], ...photos.slice(2)]);
  expect(view.getByRole('button', { name: 'Photo 1 of 8, cover', selected: true })).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Crop photo 1'));
  expect(view.UNSAFE_getByType(PhotoCropModal).props.photo).toEqual(photos[1].original);
  fireEvent.press(view.getByLabelText('Cancel crop'));
  await act(async () => { fireEvent.press(view.getByLabelText('Remove photo 1')); });
  expect(view.getByLabelText('Add photo')).toBeOnTheScreen();
  expect(view.getByLabelText('Photo 1 of 7, cover')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Add photo'));
  expect(alert).toHaveBeenCalledWith('Add photo', 'Choose a source', expect.arrayContaining([
    expect.objectContaining({ text: 'Camera' }), expect.objectContaining({ text: 'Photo Library' }),
  ]));
});

it('saves picker values, a custom pickup and the description with a trade listing', async () => {
  await AsyncStorage.setItem('listing-draft:me', JSON.stringify({ id: 'd2', initial: {
    photos: [{ uri: 'file:///docs/listing-d2/a.jpg', mimeType: null, isLocal: true }],
  } }));
  (ListingRepository.create as jest.Mock).mockResolvedValueOnce({ id: 'd2' });
  const { view } = await open();
  expect(view.getByRole('header', { name: 'Post a listing' })).toBeOnTheScreen();
  expect(view.getByLabelText('Post listing')).toBeDisabled();
  await type(view, 'Desk');
  await act(async () => { fireEvent.changeText(view.getByLabelText('Price'), '12.555'); });
  expect(view.getByText(/Enter \$0 to/)).toBeOnTheScreen();
  expect(view.getByLabelText('Post listing')).toBeDisabled();
  await act(async () => { fireEvent.press(view.getByText('Free')); });
  expect(view.getByLabelText('Post listing')).toBeEnabled();
  await act(async () => { fireEvent.press(view.getByText('Trade')); });
  expect(view.getByRole('button', { name: 'Trade', selected: true })).toBeOnTheScreen();
  for (const [row, choice] of [
    ['Category, Electronics', 'Furniture'],
    ['Condition, Like new', 'Good'],
    ['Pickup, Choose', 'Student centre'],
  ]) {
    fireEvent.press(view.getByLabelText(row));
    await act(async () => { fireEvent.press(view.getByRole('button', { name: choice })); });
    await waitFor(() => expect(view.queryAllByLabelText(choice).length).toBe(0));
    expect(view.getByLabelText(row.split(',')[0] + ', ' + choice)).toBeOnTheScreen();
  }
  fireEvent.press(view.getByLabelText('Pickup, Student centre'));
  const pickup = view.getByLabelText('Pickup spot');
  expect(pickup.props.maxLength).toBe(100);
  await act(async () => { fireEvent.changeText(pickup, 'Library steps'); });
  fireEvent(pickup, 'submitEditing');
  await waitFor(() => expect(view.queryAllByLabelText('Pickup spot').length).toBe(0));
  expect(view.getByLabelText('Pickup, Library steps')).toBeOnTheScreen();
  await act(async () => { fireEvent.changeText(view.getByLabelText('Description'), 'Oak'); });
  expect(view.getByText('3/2000')).toBeOnTheScreen();
  await act(async () => { fireEvent.press(view.getByLabelText('Post listing')); });
  expect((ListingRepository.create as jest.Mock).mock.calls[0][2]).toMatchObject({
    title: 'Desk', price: 0, is_free: false, is_trade: true, category: 'Furniture',
    condition: 'Good', pickup: 'Library steps', description: 'Oak',
  });
});

it('keeps the description above the keyboard and footer when the form gets shorter', async () => {
  const { view } = await open();
  const form = view.UNSAFE_getAllByType(ScrollView).find(node => !node.props.horizontal)!;
  const field = view.getByLabelText('Description');
  const layout = (y: number, height: number) => ({ nativeEvent: { layout: { y, height } } });
  fireEvent(form, 'layout', layout(0, 640));
  fireEvent(field, 'layout', layout(500, 80));
  fireEvent(field, 'focus');
  expect(form.instance.scrollTo).not.toHaveBeenCalled();
  fireEvent(form, 'layout', layout(0, 300));
  expect(form.instance.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 292 }));
  fireEvent(field, 'blur');
  fireEvent(form, 'layout', layout(0, 250));
  expect(form.instance.scrollTo).toHaveBeenCalledTimes(1);
});

it('keeps edits saved after a lost reply under a new draft id', async () => {
  await savedPost();
  const saved = JSON.parse((await AsyncStorage.getItem('listing-draft:me'))!);
  saved.initial.price = '25';
  await AsyncStorage.setItem('listing-draft:me', JSON.stringify(saved));
  const { view } = await open();
  expect(view.getByDisplayValue('25')).toBeTruthy();
  expect(alert).toHaveBeenCalledWith('Already posted', expect.stringContaining('new draft'));
  expect(JSON.parse((await AsyncStorage.getItem('listing-draft:me'))!).id).not.toBe('d1');
  expect(StorageRepository.removeDraftImages).not.toHaveBeenCalled();
});

it('removes rejected uploads on discard only after confirming no live listing', async () => {
  await savedPost();
  (ListingRepository.findOwned as jest.Mock).mockResolvedValue(null);
  await AsyncStorage.setItem('listing-upload:me:d1', JSON.stringify({ paths: ['unused'] }));
  const { view, nav } = await open();
  await act(async () => { fireEvent.press(view.getByLabelText('Close')); });
  (ListingRepository.findOwned as jest.Mock).mockRejectedValueOnce(new Error('offline'));
  await choose('Discard');
  expect(StorageRepository.removeDraftImages).not.toHaveBeenCalled();
  expect(where(nav)).toBe('CreateListing');
  await act(async () => { fireEvent.press(view.getByLabelText('Close')); });
  await choose('Discard');
  expect(StorageRepository.removeDraftImages).toHaveBeenCalledWith(['unused']);
  expect(where(nav)).toBe('Home');
});

it.each(['retry', 'discard'])('reports a committed post after its response was lost on %s', async action => {
  await savedPost();
  const lookup = ListingRepository.findOwned as jest.Mock;
  lookup.mockResolvedValue(null);
  (ListingRepository.create as jest.Mock).mockImplementationOnce(async (_user, id, fields) => {
    lookup.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id, ...fields });
    throw new Error('lost response');
  });
  const { view } = await open();
  await type(view, 'Bookshelf');
  const post = () => act(async () => { fireEvent.press(view.getByLabelText('Post listing')); });
  await post();
  expect(alert).toHaveBeenCalledWith("Couldn't post listing", expect.any(String));
  if (action === 'retry') await post();
  else {
    await act(async () => { fireEvent.press(view.getByLabelText('Close')); });
    await choose('Discard');
  }
  expect(alert).toHaveBeenLastCalledWith('Already posted', expect.stringContaining('My listings'));
  expect(ListingRepository.create).toHaveBeenCalledTimes(1);
  expect(StorageRepository.removeDraftImages).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem('listing-draft:me')).toBeNull();
});
