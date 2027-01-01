// ProfileRepository.deleteAccount (AX-704): mocks `supabase.rpc(...)`, same
// approach as ListingRepository.test.ts's rpc coverage. Only the new
// deleteAccount method is covered here — getById/getCurrent/upsert have no
// existing test file and are out of scope for this ticket.

const mockRpc = jest.fn();

jest.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

import { ProfileRepository } from '../ProfileRepository';

describe('ProfileRepository.deleteAccount', () => {
  afterEach(() => {
    mockRpc.mockReset();
  });

  it('binds the request to the account that confirmed deletion', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });

    await ProfileRepository.deleteAccount('user-1');

    expect(mockRpc).toHaveBeenCalledWith('delete_current_account', { expected_user_id: 'user-1' });
  });

  it('propagates an RPC error instead of swallowing it', async () => {
    mockRpc.mockResolvedValue({ data: null, error: new Error('rpc failed') });

    await expect(ProfileRepository.deleteAccount('user-1')).rejects.toThrow('rpc failed');
  });
});
