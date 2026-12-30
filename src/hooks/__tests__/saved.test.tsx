import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert } from 'react-native';
import { useToggleSaved } from '../useSavedListings';
import { queryKeys } from '../queryKeys';
import type { Listing } from '../../types';

jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../repositories/ListingRepository', () => ({
  ListingRepository: {
    toggleSaved: () => Promise.reject(new Error('Failed')),
    setSaved: () => Promise.reject(new Error('Failed')),
  },
}));

it('keeps an unrelated search running and a cold saved cache empty on failure', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { result } = renderHook(useToggleSaved, { wrapper });
  const key = queryKeys.search('new', {});
  let finish!: () => void;
  const read = client.fetchQuery({
    queryKey: key,
    queryFn: () => new Promise(resolve => { finish = () => resolve({ pages: [] }); }),
  }).catch(() => null);
  await act(async () => {
    await expect(result.current.mutateAsync({ id: 'old', saved: false } as Listing)).rejects.toThrow();
  });
  finish();
  await read;
  expect(client.getQueryData(queryKeys.savedListings('me'))).toBeUndefined();
  expect(client.getQueryData(key)).toEqual({ pages: [] });
  expect(alert).toHaveBeenCalled();
  alert.mockRestore();
});
