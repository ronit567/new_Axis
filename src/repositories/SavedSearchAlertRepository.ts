import { DisplayError } from '../lib/errors'
import { isMissingSchemaError } from '../lib/schemaLag'
import { supabase } from '../lib/supabase'
import type { ListingSearchFilters } from './ListingRepository'

export type SavedSearchCriteria = Pick<ListingSearchFilters, 'categories' | 'priceMin' | 'priceMax' | 'condition'>

const unavailable = () => new DisplayError('Saved search alerts are currently unavailable.')

export const SavedSearchAlertRepository = {
  async subscribe(query: string, filters: SavedSearchCriteria): Promise<void> {
    const { error } = await supabase.rpc('subscribe_saved_search', {
      p_query: query.trim().slice(0, 120),
      p_categories: filters.categories,
      p_price_min: filters.priceMin,
      p_price_max: filters.priceMax,
      p_condition: filters.condition,
    })
    if (isMissingSchemaError(error)) throw unavailable()
    if (error?.code === 'P0001') throw new DisplayError('Turn off a saved search before adding another. You can save up to 20.')
    if (error) throw error
  },

  async list(userId: string) {
    const { data, error } = await supabase
      .from('saved_search_alerts')
      .select('id, query, categories, price_min, price_max, condition')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    if (isMissingSchemaError(error)) throw unavailable()
    if (error) throw error
    return data ?? []
  },

  async remove(userId: string, id: string): Promise<void> {
    const { error } = await supabase.from('saved_search_alerts')
      .delete()
      .eq('user_id', userId)
      .eq('id', id)
    if (isMissingSchemaError(error)) throw unavailable()
    if (error) throw error
  },
}
