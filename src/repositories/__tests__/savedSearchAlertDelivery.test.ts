import { PushRepository } from '../PushRepository'
import { SavedSearchAlertRepository } from '../SavedSearchAlertRepository'

const mockRpc = jest.fn()
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }))

beforeEach(() => mockRpc.mockReset())

it('trims pasted non-breaking spaces using the same normalization as browse', async () => {
  mockRpc.mockResolvedValue({ data: 'id', error: null })
  await SavedSearchAlertRepository.subscribe('\u00a0CHEM 2213\u00a0', { categories: ['Textbooks'] })
  expect(mockRpc).toHaveBeenCalledWith('subscribe_saved_search', {
    p_query: 'CHEM 2213', p_categories: ['Textbooks'],
  })
})

it.each([
  ['confirm_push_installation_v3'],
  ['confirm_push_installation_v3', 'confirm_push_installation_v2'],
  ['confirm_push_installation_v3', 'confirm_push_installation_v2', 'confirm_push_installation'],
].map(calls => [calls]))('confirms with the newest available endpoint %j', async calls => {
  calls.slice(1).forEach(() => mockRpc.mockResolvedValueOnce({ error: { code: 'PGRST202' } }))
  mockRpc.mockResolvedValueOnce({ data: true, error: null })

  await expect(PushRepository.confirmInstallation({ installationId: 'id', generation: 2, capability: 'fixture' }))
    .resolves.toBe(true)
  expect(mockRpc.mock.calls.map(([operation]) => operation)).toEqual(calls)
})
