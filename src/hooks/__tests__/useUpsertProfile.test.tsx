import type { ReactNode } from 'react';
import { renderHook, act } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('../../lib/supabase', () => ({ supabase: {} }));

// Every storage and profile call is recorded here, in order.
const calls: string[] = [];
const mockRemoveAvatar = jest.fn();
const mockUploadAvatar = jest.fn();
const mockUpsert = jest.fn();

jest.mock('../../repositories/StorageRepository', () => ({
  StorageRepository: {
    removeAvatar: (...args: unknown[]) => mockRemoveAvatar(...args),
    uploadAvatar: (...args: unknown[]) => mockUploadAvatar(...args),
  },
}));

jest.mock('../../repositories/ProfileRepository', () => ({
  ProfileRepository: {
    upsert: (...args: unknown[]) => mockUpsert(...args),
  },
}));

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
  signOut: jest.fn(),
}));

import { useUpsertProfile } from '../useProfile';

const BASE = { previousAvatar: 'user-1/old.jpg', name: 'Alex Chen', program: 'Science', year: 2, bio: '' };

function renderUpsert() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useUpsertProfile(), { wrapper });
}

beforeEach(() => {
  calls.length = 0;
  mockRemoveAvatar.mockReset().mockImplementation(async () => {
    calls.push('removeAvatar');
  });
  mockUploadAvatar.mockReset().mockImplementation(async () => {
    calls.push('uploadAvatar');
    return 'user-1/new.jpg';
  });
  mockUpsert.mockReset().mockImplementation(async (_id: string, input: unknown) => {
    calls.push('upsert');
    return { id: 'user-1', ...(input as object) };
  });
});

describe('useUpsertProfile photo changes', () => {
  it('clears the path before deleting only the previous photo', async () => {
    const { result } = renderUpsert();
    await act(async () => {
      await result.current.mutateAsync({ ...BASE, removePhoto: true });
    });
    expect(calls).toEqual(['upsert', 'removeAvatar']);
    expect(mockRemoveAvatar).toHaveBeenCalledWith('user-1', BASE.previousAvatar);
    expect(mockUpsert.mock.calls[0][1]).toMatchObject({ avatar_url: null });
  });

  it.each([{ removePhoto: true }, { photo: { uri: 'new', mimeType: null } }])(
    'retains the previous photo if the save fails (%p)', async change => {
      mockUpsert.mockRejectedValue(new Error('offline'));
      const { result } = renderUpsert();
      await act(async () => {
        await expect(result.current.mutateAsync({ ...BASE, ...change })).rejects.toThrow('offline');
      });
      expect(mockRemoveAvatar).not.toHaveBeenCalled();
    },
  );

  it('lets the user retry an explicit removal after a storage failure', async () => {
    mockRemoveAvatar.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderUpsert();
    await act(async () => {
      const remove = () => result.current.mutateAsync({ ...BASE, removePhoto: true });
      await expect(remove()).resolves.toMatchObject({ removalPending: true, profile: { avatar_url: null } });
      await expect(remove()).resolves.toMatchObject({ removalPending: false });
    });
    expect(mockRemoveAvatar).toHaveBeenCalledTimes(2);
    expect(mockRemoveAvatar).toHaveBeenLastCalledWith('user-1', BASE.previousAvatar);
  });

  it('lets a newly picked photo win over a removal in the same save', async () => {
    const { result } = renderUpsert();

    await act(async () => {
      await result.current.mutateAsync({
        ...BASE,
        removePhoto: true,
        photo: { uri: 'file:///picked.jpg', mimeType: 'image/jpeg' },
      });
    });

    expect(calls).toEqual(['uploadAvatar', 'upsert', 'removeAvatar']);
    expect(mockRemoveAvatar).toHaveBeenCalledWith('user-1', BASE.previousAvatar);
    expect(mockUpsert.mock.calls[0][1]).toMatchObject({ avatar_url: 'user-1/new.jpg' });
  });

  it('does not touch the photo when neither a new photo nor a removal is given', async () => {
    const { result } = renderUpsert();

    await act(async () => {
      await result.current.mutateAsync({ ...BASE });
    });

    expect(calls).toEqual(['upsert']);
    // Omitted, not null: upsert only writes the keys it is given, so the
    // stored photo is kept.
    expect(mockUpsert.mock.calls[0][1]).not.toHaveProperty('avatar_url');
  });
});
