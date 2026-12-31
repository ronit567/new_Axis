import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { useListings } from '../useListings';
import { queryKeys } from '../queryKeys';

const mockGetAll = jest.fn();
jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: null, canBrowse: true }),
}));
jest.mock('../../repositories/ListingRepository', () => ({
  ListingRepository: { getAll: (...args: unknown[]) => mockGetAll(...args) },
}));
jest.mock('../../repositories/StorageRepository', () => ({ StorageRepository: {} }));
jest.mock('../../repositories/ListingDraft', () => ({ uploadRecord: jest.fn() }));

it.each([true, false])('refreshes a stale retained feed on return only near the top (%s)', async nearTop => {
  mockGetAll.mockReset().mockResolvedValue({ items: [], rawCount: 0 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const key = queryKeys.listings();
  const page = { items: [], rawCount: 1 };
  client.setQueryData(key, { pages: [page, page], pageParams: [0, 1] }, {
    updatedAt: Date.now() - 180_000,
  });
  const isNearTop = () => nearTop;
  const hook = renderHook<ReturnType<typeof useListings>, { active: boolean }>(({ active }) => useListings(undefined, active, isNearTop), {
    initialProps: { active: false },
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  expect(mockGetAll).not.toHaveBeenCalled();
  hook.rerender({ active: true });
  if (nearTop) {
    await waitFor(() => {
      expect(mockGetAll).toHaveBeenCalledTimes(1);
      expect(hook.result.current.data?.pages).toHaveLength(1);
    });
  } else {
    expect(mockGetAll).not.toHaveBeenCalled();
    expect(hook.result.current.data?.pages).toHaveLength(2);
  }
});
