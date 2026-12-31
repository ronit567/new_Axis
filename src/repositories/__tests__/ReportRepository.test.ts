import { ReportRepository } from '../ReportRepository'
import { supabase } from '../../lib/supabase'

jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }))

describe('ReportRepository.create', () => {
  const insert = jest.fn()

  beforeEach(() => {
    insert.mockReset().mockResolvedValue({ error: null })
    jest.mocked(supabase.from).mockReturnValue({ insert } as never)
  })

  it('files the reason, the target and a note', async () => {
    await ReportRepository.create('me', {
      targetType: 'chat',
      targetUserId: 'them',
      reason: 'threat',
      note: ' said it twice ',
    })
    expect(insert).toHaveBeenCalledWith({
      reporter_id: 'me',
      target_type: 'chat',
      target_user_id: 'them',
      target_listing_id: null,
      reason: 'threat',
      note: 'said it twice',
    })
  })

  it('leaves the note out when there is none', async () => {
    await ReportRepository.create('me', { targetType: 'user', targetUserId: 'them', reason: 'spam', note: '  ' })
    expect(insert.mock.calls[0][0]).not.toHaveProperty('note')
  })

  it("passes the server's refusal through untouched", async () => {
    const refusal = { code: 'P0001', message: 'You have already reported this.' }
    insert.mockResolvedValue({ error: refusal })
    await expect(
      ReportRepository.create('me', { targetType: 'user', targetUserId: 'them', reason: 'spam' }),
    ).rejects.toBe(refusal)
  })
})
