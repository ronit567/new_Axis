import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { useCreateListing } from '../useListings';
import { ListingRepository } from '../../repositories/ListingRepository';
import { StorageRepository } from '../../repositories/StorageRepository';

jest.mock('@react-native-async-storage/async-storage', () =>
  ({ default: require('@react-native-async-storage/async-storage/jest/async-storage-mock') }));
jest.mock('expo-crypto', () => {
  let id = 0;
  return { randomUUID: () => String(++id) };
});
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireNativeModule: jest.fn() }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../repositories/ListingRepository', () => ({
  ListingRepository: { create: jest.fn(), findOwned: jest.fn() },
}));
jest.mock('../../repositories/StorageRepository', () => {
  const upload = jest.fn().mockResolvedValue({ urls: ['url'], thumbUrls: ['thumb'], paths: ['path'] });
  return { StorageRepository: {
    uploadListingImages: upload, uploadListingImageAdditions: upload, deleteListingImages: jest.fn(),
  } };
});

it('keeps photos on an uncertain response and reconciles the draft after reopening', async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const input = {
    listingId: 'draft', title: 'Desk', price: 10, description: '', pickup: '', condition: 'Good' as const,
    category: 'Furniture', is_free: false, is_trade: false, photos: [{ uri: 'file://photo', mimeType: null }],
  };
  const create = ListingRepository.create as jest.Mock;
  const lookup = ListingRepository.findOwned as jest.Mock;
  create.mockRejectedValue(new Error('lost reply'));
  lookup?.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ...input, id: 'draft', image_urls: ['url'], thumb_urls: ['thumb'] });
  const first = renderHook(useCreateListing, { wrapper });
  await act(async () => {
    await expect(first.result.current.mutateAsync(input)).rejects.toThrow();
  });
  expect(StorageRepository.deleteListingImages).not.toHaveBeenCalled();
  first.unmount();
  const second = renderHook(useCreateListing, { wrapper });
  await act(async () => {
    await expect(second.result.current.mutateAsync(input)).resolves.toMatchObject({ id: 'draft' });
  });
  expect(StorageRepository.uploadListingImageAdditions).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith('me', 'draft', expect.objectContaining({ image_urls: ['url'] }));
  expect(lookup).toHaveBeenCalledWith('me', 'draft');
});

import { openDraft } from '../../repositories/ListingDraft';
import * as Expo from 'expo';

it('restores the latest fields, crop and original for the same account until cleared', async () => {
  const files = {
    documentDirectory: 'file:///documents/', copyAsync: jest.fn(), makeDirectoryAsync: jest.fn(),
    deleteAsync: jest.fn().mockResolvedValue(undefined),
  };
  (Expo.requireNativeModule as jest.Mock).mockReturnValue(files);
  const draft = await openDraft('user');
  const photo = { uri: 'crop', original: { uri: 'original', width: 40, height: 50 }, mimeType: null, isLocal: true };
  await Promise.all([draft.save({ title: 'first' }), draft.save({ title: 'second', photos: [photo] })]);
  expect((await openDraft('other')).initial).toBeUndefined();
  const reopened = await openDraft('user');
  expect(reopened.id).toBe(draft.id);
  expect(reopened.initial?.title).toBe('second');
  expect(reopened.initial?.photos?.[0].uri).toMatch(/^file:\/\/\/documents/);
  expect(files.copyAsync).toHaveBeenCalledTimes(2);
  await reopened.clear();
  expect((await openDraft('user')).initial).toBeUndefined();
});
