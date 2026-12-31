import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { SavedSearchAlertRepository } from '../../repositories/SavedSearchAlertRepository'
import SavedSearchAlertsScreen from '../SavedSearchAlertsScreen'

jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'buyer' } }) }))
jest.mock('../../lib/supabase', () => ({ supabase: {} }))

afterEach(() => jest.restoreAllMocks())

it('shows saved criteria and turns off only the selected search', async () => {
  const chemistry = {
    id: 'first', query: 'chem 2213', categories: ['Textbooks'], price_min: null, price_max: 60, condition: 'Good',
  }
  const furniture = {
    id: 'second', query: '', categories: ['Furniture'], price_min: null, price_max: 0, condition: null,
  }
  jest.spyOn(SavedSearchAlertRepository, 'list')
    .mockResolvedValueOnce([chemistry, furniture])
    .mockResolvedValue([furniture])
  const remove = jest.spyOn(SavedSearchAlertRepository, 'remove').mockResolvedValue()
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity } },
  })
  const view = render(
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
    }}>
      <QueryClientProvider client={client}>
        <SavedSearchAlertsScreen navigation={{ goBack: jest.fn() } as never} route={{} as never} />
      </QueryClientProvider>
    </SafeAreaProvider>,
  )

  expect(await screen.findByText('Textbooks · Good · Up to $60')).toBeOnTheScreen()
  const turnOff = screen.getByRole('button', { name: 'Turn off alert for chem 2213' })
  fireEvent.press(turnOff)
  await waitFor(() => expect(remove).toHaveBeenCalledWith('buyer', 'first'))
  expect(await screen.findByRole('button', { name: 'Turn off alert for Furniture · Free', disabled: false })).toBeOnTheScreen()
  await waitFor(() => expect(screen.queryByText('chem 2213')).toBeNull())
  view.unmount()
  client.clear()
})
