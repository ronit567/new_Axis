import { Alert } from 'react-native'
import { errorMessage } from '../lib/errors'
import { useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { ListingRepository, ListingsPage } from '../repositories/ListingRepository'
import { useAuth } from '../context/AuthContext'
import { queryKeys } from './queryKeys'
import { patchQueriesKeepingAge } from './cachePatch'
import { Listing } from '../types'

export function useSavedListings() {
  const { user } = useAuth()
  return useQuery({
    queryKey: queryKeys.savedListings(user?.id ?? ''),
    queryFn: () => {
      if (!user) return []
      return ListingRepository.getSavedByUser(user.id)
    },
    enabled: !!user,
  })
}

// Only confirmed saves enter the saved list. Feed flags are optimistic,
// and each update touches just the row the person tapped.
export function useToggleSaved() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  function patch(listing: Listing, saved: boolean, confirmed = false) {
    const update = (item: Listing) => item.id === listing.id ? { ...item, saved } : item
    for (const name of ['listings', 'search']) {
      patchQueriesKeepingAge<InfiniteData<ListingsPage, number>>(queryClient,
        { queryKey: [name] }, old => old && ({
          ...old,
          pages: old.pages.map(page => ({ ...page, items: page.items.map(update) })),
        }), confirmed,
      )
    }
    for (const name of ['sellerListings', 'discoveryListings']) {
      patchQueriesKeepingAge<Listing[]>(queryClient,
        { queryKey: [name] }, old => old?.map(update), confirmed,
      )
    }
    patchQueriesKeepingAge<Listing | null>(queryClient,
      { queryKey: queryKeys.listing(listing.id), exact: true }, old => old && update(old), confirmed,
    )
  }

  return useMutation({
    mutationKey: ['setSaved'],
    scope: { id: 'saved:' + user?.id },
    mutationFn: (listing: Listing) => {
      if (!user) throw new Error('Not signed in')
      return ListingRepository.setSaved(listing.id, user.id, !listing.saved)
    },
    onMutate: listing => patch(listing, !listing.saved),
    onError: (error, listing) => {
      patch(listing, listing.saved)
      Alert.alert("Couldn't update saved listings", errorMessage(error))
    },
    onSuccess: (_data, listing) => {
      if (!user) return
      patch(listing, !listing.saved, true)
      const queryKey = queryKeys.savedListings(user.id)
      patchQueriesKeepingAge<Listing[]>(queryClient, { queryKey, exact: true }, old => {
        if (!old) return undefined
        const others = old.filter(item => item.id !== listing.id)
        return listing.saved ? others : [{ ...listing, saved: true }, ...others]
      }, true)
      queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false })
    },
  })
}
