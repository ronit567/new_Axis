import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { useToggleSaved } from '../../hooks/useSavedListings';
import type { Listing } from '../../types';

let mockSaved = false;
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../repositories/ListingRepository', () => ({
  ListingRepository: { setSaved: async (_i: string, _u: string, s: boolean) => { mockSaved = s; } },
}));

it('a feed refresh that started before the tap does not undo the heart', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const { result } = renderHook(useToggleSaved, { wrapper: ({ children }: { children: ReactNode }) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  const page = (saved: boolean) => ({ pages: [{ items: [{ id: 'a', saved }], rawCount: 1 }], pageParams: [0] });
  client.setQueryData(['listings', 'all'], page(false));
  let land!: () => void;
  const refresh = client.fetchQuery({ queryKey: ['listings', 'all'], staleTime: 0,
    queryFn: () => { const seen = mockSaved; return new Promise(r => { land = () => r(page(seen)); }); } }).catch(() => null);
  await act(async () => { await result.current.mutateAsync({ id: 'a', saved: false } as Listing); });
  await act(async () => { land(); await refresh; });
  expect(mockSaved).toBe(true);
  expect((client.getQueryData(['listings', 'all']) as any).pages[0].items[0].saved).toBe(true);
});
