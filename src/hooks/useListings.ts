import { useEffect, useState } from 'react'
import { uploadRecord } from '../repositories/ListingDraft'
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query'
import {
  ListingRepository,
  CreateListingInput,
  ListingSearchFilters,
  ListingsPage,
  LISTINGS_PAGE_SIZE,
  SEARCH_PAGE_SIZE,
} from '../repositories/ListingRepository'
import { StorageRepository, type LocalPhoto } from '../repositories/StorageRepository'

export type { LocalPhoto }
import { useAuth } from '../context/AuthContext'
import { queryKeys } from './queryKeys'
import { MyListing } from '../types'

const SEARCH_DEBOUNCE_MS = 300
// Matches QueryProvider's default; named because the feed reasons about it.
const FEED_STALE_MS = 2 * 60 * 1000

// Home feed. Runs signed in or as a guest (0053 lets anon read active
// listings); a guest's page carries no sellers and nothing saved. Same cache
// key either way — AuthProvider clears the cache when a guest signs in.
// Offset-paginated so pull-to-refresh/onEndReached hit real queries instead of
// fetching everything at once (further FlatList/perf tuning is AX-905).
export function useListings(category?: string, active = true, isNearTop?: () => boolean) {
  const { user, canBrowse } = useAuth()
  const queryClient = useQueryClient()
  const queryKey = queryKeys.listings(category)

  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => {
      if (!canBrowse) return { items: [], rawCount: 0 }
      return ListingRepository.getAll(user?.id ?? null, {
        category,
        limit: LISTINGS_PAGE_SIZE,
        offset: pageParam,
      })
    },
    initialPageParam: 0,
    // Key off rawCount, not items.length — a page can have fewer mapped items
    // than rows fetched (see ListingRepository.getAll) without being the last page.
    getNextPageParam: (lastPage, allPages) =>
      lastPage.rawCount < LISTINGS_PAGE_SIZE ? undefined : allPages.length * LISTINGS_PAGE_SIZE,
    enabled: canBrowse,
    staleTime: FEED_STALE_MS,
    // Handled by the effect below. Left on, a stale remount refetches EVERY
    // loaded page, strictly one after another.
    refetchOnMount: false,
  })

  // Pull-to-refresh should re-check the top of the feed, not re-run one
  // network request per page the user has scrolled through — react-query's
  // plain refetch() re-fetches every loaded page. Trim the cache down to the
  // first page before refetching so exactly one request fires; deeper pages
  // are dropped and reload naturally as the user scrolls back down.
  const refreshFirstPage = () => {
    queryClient.setQueryData<InfiniteData<ListingsPage, number>>(queryKey, (old) =>
      old && old.pages.length > 1
        ? { pages: old.pages.slice(0, 1), pageParams: old.pageParams.slice(0, 1) }
        : old,
    )
    return queryClient.refetchQueries({ queryKey, exact: true })
  }

  // Retained tabs keep scroll offsets. Only refresh stale data on activation
  // near the top; a reader further down can refresh without losing their place
  // until they explicitly pull to refresh.
  const userId = user?.id
  useEffect(() => {
    if (!active || !canBrowse || isNearTop?.() === false) return
    const state = queryClient.getQueryState(queryKey)
    if (!state?.data || state.fetchStatus !== 'idle') return
    const stale = state.isInvalidated || Date.now() - state.dataUpdatedAt > FEED_STALE_MS
    if (stale) void refreshFirstPage()
  }, [userId, canBrowse, category, active, isNearTop])

  return { ...query, refreshFirstPage }
}

export function useListing(id: string) {
  const { user, canBrowse } = useAuth()
  return useQuery({
    queryKey: queryKeys.listing(id),
    queryFn: () => {
      if (!canBrowse) return null
      return ListingRepository.getById(id, user?.id ?? null)
    },
    enabled: canBrowse && !!id,
  })
}

// Debounces both `query` and `filters` on the same timer — filter taps come
// in bursts (rapid category-chip toggling, holding the price +/- button)
// just like keystrokes do, so firing a request per tap while the filter
// sheet is still open would be wasteful. `filters` is a fresh object every
// render (the caller builds it inline), so it's compared by serialized value
// rather than reference for the effect to settle once taps stop.
//
// Offset-paginated like useListings, so a broad search isn't capped at one
// page with no way to see more — onEndReached loads the next page instead.
export function useListingCategoryCounts(active: boolean) {
  const { user, canBrowse } = useAuth()
  return useQuery({
    queryKey: ['listingCategoryCounts', user?.id ?? null],
    queryFn: ListingRepository.getCategoryCounts,
    enabled: canBrowse && active,
  })
}

export function useDiscoveryListings(category?: string, excludeId?: string, enabled = true) {
  const { user, canBrowse } = useAuth()
  return useQuery({
    queryKey: ['discoveryListings', user?.id ?? null, category, excludeId],
    queryFn: async () => (await ListingRepository.getAll(user?.id ?? null, { category, excludeId, limit: 4 })).items,
    enabled: canBrowse && enabled,
  })
}

export function useSearchListings(query: string, filters: ListingSearchFilters) {
  const { user, canBrowse } = useAuth()
  const filtersKey = JSON.stringify(filters)
  const [debounced, setDebounced] = useState({ query, filters, filtersKey })
  const isDebouncing = query !== debounced.query || filtersKey !== debounced.filtersKey

  useEffect(() => {
    const timer = setTimeout(() => setDebounced({ query, filters, filtersKey }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query, filtersKey])

  const result = useInfiniteQuery({
    queryKey: queryKeys.search(debounced.query, debounced.filters),
    queryFn: ({ pageParam }) => {
      if (!canBrowse) return { items: [], rawCount: 0 }
      return ListingRepository.search(debounced.query, debounced.filters, user?.id, {
        limit: SEARCH_PAGE_SIZE,
        offset: pageParam,
      })
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.rawCount < SEARCH_PAGE_SIZE ? undefined : allPages.length * SEARCH_PAGE_SIZE,
    enabled: canBrowse,
    // Every debounced keystroke is a new query key, which starts with no data —
    // so the screen tore the whole results grid down to skeletons and rebuilt
    // it from nothing, several times per typed phrase. Keeping the previous
    // results on screen until the new ones land avoids both the flash and the
    // churn; `isPlaceholderData` tells the screen it is showing the old set.
    placeholderData: keepPreviousData,
  })
  return { ...result, isDebouncing }
}

// Form input: image_urls/thumb_urls don't exist yet at submit time, only the
// local picker photos — uploadListingImageAdditions produces the real URLs during the
// mutation.
export type CreateListingFormInput = Omit<CreateListingInput, 'image_urls' | 'thumb_urls'> & {
  listingId: string
  photos: LocalPhoto[]
}

export function useCreateListing() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['createListing'],
    mutationFn: async ({ listingId, photos, ...fields }: CreateListingFormInput) => {
      if (!user) throw new Error('Not signed in')
      const record = uploadRecord(user.id, listingId)
      const previous = await record.read()
      let found = previous ? await ListingRepository.findOwned(user.id, listingId) : null

      // Unique batches also work after interruption in the middle of an upload.
      const sources = photos.map(photo => photo.uri)
      let upload = previous
      if (!upload || JSON.stringify(upload.sources) !== JSON.stringify(sources)) {
        if (previous?.paths.length && !found) {
          // Do not reuse a batch after a partial cleanup.
          await record.write({ ...previous, sources: [] })
          await StorageRepository.removeDraftImages(previous.paths)
        }
        // Persist every intended object path before the first byte is sent.
        // Empty sources mean an interrupted batch must be cleaned up, never reused.
        const checkpoint = (paths: string[]) => record.write({ paths, urls: [], thumbUrls: [], sources: [] })
        const images = await StorageRepository.uploadListingImageAdditions(
          user.id, listingId, photos, found ? undefined : checkpoint,
        )
        upload = { ...images, sources }
        try {
          await record.write(upload)
        } catch (error) {
          await StorageRepository.deleteListingImages(images.paths)
          throw error
        }
      }
      const requested = { ...fields, image_urls: upload.urls, thumb_urls: upload.thumbUrls }
      if (!found) {
        try {
          return await ListingRepository.create(user.id, listingId, requested)
        } catch (error) {
          // A timeout can happen after commit. Keep the manifest if the read fails too.
          found = await ListingRepository.findOwned(user.id, listingId).catch(() => null)
          if (!found) throw error
        }
      }

      // The draft may have changed between the original post and this retry.
      const patch: Partial<CreateListingInput> = {}
      for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
        if (found[key] !== fields[key]) Object.assign(patch, { [key]: fields[key] })
      }
      if (JSON.stringify(found.image_urls) !== JSON.stringify(upload.urls) ||
          JSON.stringify(found.thumb_urls) !== JSON.stringify(upload.thumbUrls)) {
        patch.image_urls = upload.urls
        patch.thumb_urls = upload.thumbUrls
      }
      if (Object.keys(patch).length) {
        await ListingRepository.updateListing(listingId, user.id, patch,
          [...found.image_urls, ...(found.thumb_urls ?? [])])
      }
      return { ...found, ...patch }
    },
    // The poster's own feed and search never show their own listings (see
    // invalidateAfterListingMutation), so only their manage list and their own
    // storefront can change — not every storefront, and not the feed.
    onSuccess: () => {
      if (!user) return
      queryClient.invalidateQueries({ queryKey: queryKeys.myListings(user.id) })
      queryClient.invalidateQueries({ queryKey: queryKeys.sellerListings(user.id) })
    },
  })
}

// ManageListingsScreen: the current user's own listings, any status.
export function useMyListings() {
  const { user } = useAuth()
  return useQuery({
    queryKey: queryKeys.myListings(user?.id ?? ''),
    queryFn: () => ListingRepository.getBySeller(user!.id),
    enabled: !!user,
  })
}

// SellerProfileScreen: another user's active listings (public storefront).
export function useSellerListings(sellerId: string) {
  const { user } = useAuth()
  return useQuery({
    queryKey: queryKeys.sellerListings(sellerId),
    queryFn: () => ListingRepository.getActiveBySeller(sellerId, user!.id),
    enabled: !!user && !!sellerId,
  })
}

// Every cache on THIS device that a change to one of the user's own listings can
// affect: their manage list, their own storefront, the listing's detail, and
// their saved list (in case they saved their own listing before that was
// hidden).
//
// Not the Home feed or search. Both exclude the caller's own listings in the
// query itself (`.neq('seller_id', userId)` in ListingRepository.getAll and
// .search), so nothing the user does to their own listing can change a row in
// either. Invalidating them anyway refetched every loaded page of the feed and
// of each cached search, two requests per page, on every create, mark-sold,
// relist, delete and edit — busiest at the start of term, when posting peaks.
// Other people's devices pick the change up on their own next fetch.
//
// Exported so useUpdateListing (useListingEdits.ts) can reuse it for the same
// invalidation surface a direct listing update affects.
export function invalidateAfterListingMutation(
  queryClient: QueryClient,
  userId: string,
  listingId: string,
) {
  queryClient.invalidateQueries({ queryKey: queryKeys.sellerListings(userId) })
  queryClient.invalidateQueries({ queryKey: queryKeys.myListings(userId) })
  queryClient.invalidateQueries({ queryKey: queryKeys.savedListings(userId) })
  queryClient.invalidateQueries({ queryKey: queryKeys.listing(listingId) })
}

// AX-304: ManageListingsScreen's "mark sold" action. Optimistically flips the
// row in the myListings cache (and derives soldFor from price, matching
// toMyListing) so the tab counts/badge update instantly; onSuccess invalidates
// every other cache the status change can affect.
export function useMarkListingSold() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['markListingSold'],
    mutationFn: (listingId: string) => {
      if (!user) throw new Error('Not signed in')
      return ListingRepository.markSold(listingId, user.id)
    },
    onMutate: async (listingId) => {
      if (!user) return undefined
      const key = queryKeys.myListings(user.id)
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<MyListing[]>(key)
      queryClient.setQueryData<MyListing[]>(key, (old) =>
        old?.map((l) =>
          l.id === listingId ? { ...l, status: 'sold' as const, soldFor: l.price } : l,
        ),
      )
      return { key, previous }
    },
    onError: (_e, _v, context) => {
      if (context) queryClient.setQueryData(context.key, context.previous)
    },
    onSuccess: (_d, listingId) => {
      if (user) invalidateAfterListingMutation(queryClient, user.id, listingId)
    },
  })
}

// AX-304: ManageListingsScreen's "relist" action — the inverse of markSold.
export function useRelistListing() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['relistListing'],
    mutationFn: (listingId: string) => {
      if (!user) throw new Error('Not signed in')
      return ListingRepository.relist(listingId, user.id)
    },
    onMutate: async (listingId) => {
      if (!user) return undefined
      const key = queryKeys.myListings(user.id)
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<MyListing[]>(key)
      queryClient.setQueryData<MyListing[]>(key, (old) =>
        old?.map((l) =>
          l.id === listingId ? { ...l, status: 'active' as const, soldFor: undefined } : l,
        ),
      )
      return { key, previous }
    },
    onError: (_e, _v, context) => {
      if (context) queryClient.setQueryData(context.key, context.previous)
    },
    onSuccess: (_d, listingId) => {
      if (user) invalidateAfterListingMutation(queryClient, user.id, listingId)
    },
  })
}

// AX-304: ManageListingsScreen's "delete" action.
export function useDeleteListing() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['deleteListing'],
    mutationFn: (listingId: string) => {
      if (!user) throw new Error('Not signed in')
      return ListingRepository.deleteListing(listingId, user.id)
    },
    onMutate: async (listingId) => {
      if (!user) return undefined
      const key = queryKeys.myListings(user.id)
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<MyListing[]>(key)
      queryClient.setQueryData<MyListing[]>(key, (old) => old?.filter((l) => l.id !== listingId))
      return { key, previous }
    },
    onError: (_e, _v, context) => {
      if (context) queryClient.setQueryData(context.key, context.previous)
    },
    onSuccess: (_d, listingId) => {
      if (user) invalidateAfterListingMutation(queryClient, user.id, listingId)
    },
  })
}
