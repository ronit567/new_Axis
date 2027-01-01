import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { useCreateListing } from '../../hooks/useListings';
import { ListingRepository } from '../../repositories/ListingRepository';

jest.mock('@react-native-async-storage/async-storage', () =>
  ({ default: require('@react-native-async-storage/async-storage/jest/async-storage-mock') }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

// A one-row server: the insert commits, then its reply is lost.
let mockRow: Record<string, unknown> | null = null;
let mockOnline = false;
jest.mock('../../repositories/ListingRepository', () => ({
  ListingRepository: {
    create: jest.fn(async (_s, id, data) => {
      mockRow = { id, ...data };
      if (!mockOnline) throw new Error('Network request failed');
      return mockRow;
    }),
    findOwned: jest.fn(async () => {
      if (!mockOnline) throw new Error('Network request failed');
      return mockRow;
    }),
    updateListing: jest.fn(async (_id, _s, patch) => { mockRow = { ...mockRow, ...patch }; }),
  },
}));
jest.mock('../../repositories/StorageRepository', () => ({ StorageRepository: {
  uploadListingImageAdditions: jest.fn(async (_s, _l, photos) => ({
    urls: photos.map((p: any) => 'url:' + p.uri), thumbUrls: photos.map((p: any) => 'thumb:' + p.uri), paths: [],
  })),
  deleteListingImages: jest.fn(),
} }));

it('applies the latest fields and photos on retry after a lost reply', async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { gcTime: Infinity } } });
  const { result } = renderHook(useCreateListing, { wrapper: ({ children }: { children: ReactNode }) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  const desk = {
    listingId: 'draft', title: 'Desk', price: 40, description: '', pickup: '', condition: 'Good' as const,
    category: 'Furniture', is_free: false, is_trade: false, photos: [{ uri: 'desk', mimeType: null }],
  };
  await act(async () => {
    await expect(result.current.mutateAsync(desk)).rejects.toThrow('Network request failed');
  });
  mockOnline = true;
  await act(async () => {
    await result.current.mutateAsync({
      ...desk, title: 'Lamp', price: 15, photos: [{ uri: 'lamp', mimeType: null }],
    });
  });
  expect(ListingRepository.create).toHaveBeenCalledTimes(1);
  expect(ListingRepository.updateListing).toHaveBeenCalledWith('draft', 'me', {
    title: 'Lamp', price: 15, image_urls: ['url:lamp'], thumb_urls: ['thumb:lamp'],
  }, ['url:desk', 'thumb:desk']);
  expect(mockRow).toMatchObject({ title: 'Lamp', price: 15, image_urls: ['url:lamp'] });
});
