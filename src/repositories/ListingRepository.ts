import { asError } from '../lib/errors'
import { StorageRepository } from './StorageRepository'
import { supabase } from '../lib/supabase'
import { GUEST_LISTING_COLUMNS, toListing, toMyListing, type GuestListingRow } from './mappers'
import { Listing, ListingCondition, MyListing } from '../types'
import type { ListingRow, ProfileRow } from '../types/database'

export type CreateListingInput = {
  title: string
  description: string
  price: number
  is_free: boolean
  is_trade: boolean
  condition: 'Like new' | 'Good' | 'Fair'
  category: string
  course_code?: string | null
  pickup: string
  image_urls: string[]
  // Grid variants, index-parallel to image_urls (0023). Always written
  // together with image_urls — a photo change updates both arrays.
  thumb_urls: string[]
}

// 0021/pickup picker: pickup is a low-risk field (never review-gated, same as
// price/description/is_free/is_trade) — both CreateListingScreen and
// EditListingScreen can set it directly.
export type UpdateListingInput = CreateListingInput

export type GetAllListingsOptions = {
  category?: string
  excludeId?: string
  limit?: number
  offset?: number
}

// rawCount is the number of rows the range() query actually returned, before
// any get dropped for a missing seller join. Pagination must key off this
// (not items.length) or a page with dropped rows looks short and
// getNextPageParam stops early even though more rows exist past the range.
export type ListingsPage = {
  items: Listing[]
  rawCount: number
  fuzzy?: boolean
}

// AX-201: one page of the home feed. Kept in sync with useListings' getNextPageParam.
export const LISTINGS_PAGE_SIZE = 20

export type ListingSort = 'relevance' | 'newest' | 'price_asc' | 'price_desc'

export type ListingSearchFilters = {
  categories?: string[]
  priceMin?: number
  priceMax?: number
  condition?: ListingCondition
  sort?: ListingSort
}

export type SearchOptions = {
  limit?: number
  offset?: number
}

// One page of search results — offset-paginated the same way as the home
// feed, so a broad query (no text, no filters) loads a bounded page instead
// of pulling every active listing (and feeding every id into the saved-ids
// IN()) in one request. Kept in sync with useSearchListings' getNextPageParam.
export const SEARCH_PAGE_SIZE = 20

// Postgres ILIKE treats \, %, and _ as pattern metacharacters. Escape them in
// user-supplied text before wrapping it in %...% so a search for "50%" or
// "intro_bio" matches literally instead of matching arbitrary characters.
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

// Build the PostgREST `or(...)` filter matching the text in EITHER title or
// description. Unlike the single-column `.ilike()` builder (which fully
// parameterizes its value), `.or()` embeds the value in PostgREST's own
// filter-string grammar — so on top of LIKE-escaping we double-quote the
// pattern and escape backslashes/quotes, otherwise a query containing a comma,
// period, parenthesis, or quote would break the parse or alter the filter.
function buildTextFilter(text: string): string {
  const pattern = `%${escapeLikePattern(text)}%`
  const quoted = `"${pattern.replace(/["\\]/g, (char) => `\\${char}`)}"`
  return `title.ilike.${quoted},description.ilike.${quoted}`
}

// listing_id set the current user has saved, scoped to the given ids so the
// IN() stays bounded to one page of search results instead of the user's
// whole saved-listings history.
async function getSavedIds(userId: string, listingIds: string[]): Promise<Set<string>> {
  if (listingIds.length === 0) return new Set()

  const { data, error } = await supabase
    .from('saved_listings')
    .select('listing_id')
    .eq('user_id', userId)
    .in('listing_id', listingIds)
  if (error) throw asError(error)

  return new Set((data ?? []).map((row) => row.listing_id))
}

// Feed and search read the same shape. Signed in, sellers ride along as a
// PostgREST embedded join: one round trip instead of a second profiles query,
// and RLS still applies to the embedded row, so a hidden (e.g. blocked) seller
// comes back null. A guest (no viewer id) reads through 0053's anon grant,
// which has no seller_id and no profiles at all — so no embed, and the columns
// are named because `*` would include seller_id.
const WITH_SELLER = '*, seller:profiles!listings_seller_id_fkey(*)'

function missingSearchRpc(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883'
}

function listingsSelect(viewerId: string | null): string {
  return viewerId ? WITH_SELLER : GUEST_LISTING_COLUMNS
}

// rawCount is the fetched row count, whatever happens to the rows after —
// pagination keys off it (see ListingsPage).
async function toListingsPage(data: unknown[] | null, viewerId: string | null): Promise<ListingsPage> {
  if (!data || data.length === 0) return { items: [], rawCount: 0 }

  // A guest has no seller to show and nothing saved.
  if (!viewerId) {
    const rows = data as GuestListingRow[]
    return { items: rows.map((row) => toListing(row, null, false)), rawCount: rows.length }
  }

  const rows = data as (ListingRow & { seller: ProfileRow | null })[]
  const savedIds = await getSavedIds(viewerId, rows.map((row) => row.id))

  // seller_id is a NOT NULL FK, so a missing seller would mean a broken
  // reference — skip rather than crash the whole page over one bad row.
  const items = rows.reduce<Listing[]>((acc, { seller, ...row }) => {
    if (seller) acc.push(toListing(row, seller, savedIds.has(row.id)))
    return acc
  }, [])
  return { items, rawCount: rows.length }
}

// The shape here is the contract screens/hooks build against so nothing
// imports supabase directly.
export const ListingRepository = {
  // userId is null for a signed-out guest (0053): active listings, no sellers.
  async getAll(userId: string | null, options: GetAllListingsOptions = {}): Promise<ListingsPage> {
    const { category, excludeId, limit = LISTINGS_PAGE_SIZE, offset = 0 } = options

    let query = supabase
      .from('listings')
      .select(listingsSelect(userId))
      .eq('status', 'active')

    // Exclude the caller's own listings — the home feed is for browsing what
    // *other* people are selling; a seller manages their own listings from
    // Profile/ManageListings. Filtered server-side (not in the mapping) so it
    // happens before range()/rawCount and pagination stays correct. A guest
    // owns nothing, and could not filter on seller_id anyway (0053).
    if (userId) query = query.neq('seller_id', userId)

    if (category) {
      query = query.eq('category', category)
    }

    if (excludeId) query = query.neq('id', excludeId)

    const { data, error } = await query
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)
    if (error) throw asError(error)

    return toListingsPage(data, userId)
  },
  // AX-501: detail view fetches fresh from the DB (not the possibly-stale
  // object a list screen navigated with) so a listing deleted after being
  // saved/messaged-about resolves to null instead of showing ghost data.
  // No `status` filter here (unlike getAll) — sold listings must still open.
  // Takes the viewer's id explicitly (useListing already has it from useAuth)
  // rather than resolving it from the session like main's interim version did
  // — one fewer auth round trip, and the seller/saved lookups run in parallel.
  // userId is null for a signed-out guest, whose read (0053) only ever finds
  // active listings, and never their seller.
  async getById(id: string, userId: string | null): Promise<Listing | null> {
    if (!userId) {
      let { data: guestRow, error: guestError } = await supabase
        .from('listings')
        .select(`${GUEST_LISTING_COLUMNS}, course_code`)
        .eq('id', id)
        .maybeSingle()
      if (guestError?.code === '42703') {
        const legacy = await supabase.from('listings').select(GUEST_LISTING_COLUMNS).eq('id', id).maybeSingle()
        guestRow = legacy.data as typeof guestRow
        guestError = legacy.error
      }
      if (guestError) throw guestError
      return guestRow ? toListing(guestRow as unknown as GuestListingRow, null, false) : null
    }

    const { data: row, error } = await supabase
      .from('listings')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (error) throw asError(error)
    if (!row) return null

    const [{ data: seller, error: sellerError }, { data: savedRow, error: savedError }] =
      await Promise.all([
        supabase.from('profiles').select('*').eq('id', row.seller_id).maybeSingle(),
        supabase
          .from('saved_listings')
          .select('listing_id')
          .eq('user_id', userId)
          .eq('listing_id', row.id)
          .maybeSingle(),
      ])
    if (sellerError) throw sellerError
    if (savedError) throw savedError

    // seller_id is a NOT NULL FK, so a missing seller means a broken
    // reference — treat the listing as unavailable rather than rendering it
    // with no seller info (mirrors the skip-on-missing-seller rule in getAll).
    if (!seller) return null

    return toListing(row, seller, !!savedRow)
  },
  // AX-302/AX-401: listingId is caller-generated (see useCreateListing) so images
  // can be uploaded to their final path *before* this insert runs — this call only
  // ever persists image_urls that are already live in storage.
  async create(sellerId: string, listingId: string, data: CreateListingInput): Promise<ListingRow> {
    const { data: row, error } = await supabase
      .from('listings')
      .insert({ id: listingId, seller_id: sellerId, ...data })
      .select('*')
      .single()
    if (error) throw asError(error)

    return row
  },

  async findOwned(sellerId: string, listingId: string): Promise<ListingRow | null> {
    const { data, error } = await supabase.from('listings').select('*')
      .eq('id', listingId).eq('seller_id', sellerId).maybeSingle()
    if (error) throw asError(error)
    return data
  },
  // ManageListingsScreen's own-listings view (all statuses, not just active).
  async getBySeller(sellerId: string): Promise<MyListing[]> {
    const { data: rows, error } = await supabase
      .from('listings')
      .select('*')
      .eq('seller_id', sellerId)
      .order('created_at', { ascending: false })
    if (error) throw asError(error)
    if (!rows || rows.length === 0) return []

    // saved_select_own (0002) scopes saved_listings select to the caller's own
    // rows, so querying the table directly here would only ever see whether
    // *this* signed-in user saved their own listing — never the real count
    // across everyone. my_listing_save_counts() (0006) is a SECURITY DEFINER
    // RPC scoped to the caller's own listings that aggregates across users.
    //
    // The save count is secondary metadata (shown only on ManageListings). If
    // the RPC errors — e.g. 0006 isn't applied in this environment — fall back
    // to 0 rather than failing the whole own-listings fetch: otherwise the
    // owner's Profile and ManageListings would show ZERO listings because of a
    // non-critical count lookup, even though the listings themselves loaded
    // fine (this is the getBySeller-only failure that made Profile read empty
    // while the public storefront via getActiveBySeller still rendered them).
    const { data: saveCounts, error: savesError } = await supabase.rpc('my_listing_save_counts')

    const savesByListing = new Map(
      savesError ? [] : (saveCounts ?? []).map(({ listing_id, saves }) => [listing_id, saves]),
    )

    return rows.map((row) => toMyListing(row, savesByListing.get(row.id) ?? 0))
  },
  // SellerProfileScreen: another user's public storefront — active listings
  // only (unlike getBySeller, which is the owner's own manage view), with the
  // viewer's saved flags folded in. Same join/skip rules as getAll.
  async getActiveBySeller(sellerId: string, viewerId: string): Promise<Listing[]> {
    // Seller embedded like getAll/search — one round trip for rows + profile.
    const { data, error } = await supabase
      .from('listings')
      .select('*, seller:profiles!listings_seller_id_fkey(*)')
      .eq('seller_id', sellerId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
    if (error) throw asError(error)
    if (!data || data.length === 0) return []

    const rows = data as unknown as (ListingRow & { seller: ProfileRow | null })[]
    const savedIds = await getSavedIds(viewerId, rows.map((row) => row.id))

    // seller_id is a NOT NULL FK, so a missing (or RLS-hidden) profile means
    // there's no storefront to show — treat it as empty rather than crash it.
    return rows.reduce<Listing[]>((acc, { seller, ...row }) => {
      if (seller) acc.push(toListing(row, seller, savedIds.has(row.id)))
      return acc
    }, [])
  },
  async setSaved(listingId: string, userId: string, saved: boolean): Promise<void> {
    const table = supabase.from('saved_listings')
    const { error } = saved
      ? await table.insert({ user_id: userId, listing_id: listingId })
      : await table.delete().eq('user_id', userId).eq('listing_id', listingId)
    if (error && !(saved && error.code === '23505')) throw asError(error)
  },
  // AX-202: saved listings, most-recently-saved first. Two round trips (saved
  // ids, then the listings/sellers themselves) since saved_listings has no
  // listing columns of its own to select alongside.
  async getSavedByUser(userId: string): Promise<Listing[]> {
    const { data: savedRows, error: savedError } = await supabase
      .from('saved_listings')
      .select('listing_id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    if (savedError) throw savedError
    if (!savedRows || savedRows.length === 0) return []

    const listingIds = savedRows.map((row) => row.listing_id)
    // Match getAll's active-only filter: there's no "sold"/"unavailable" badge
    // in the UI yet, so a sold listing would look identical to a live one in
    // the Saved list — excluding it here avoids a misleading duplicate-looking
    // entry. Revisit once a status badge exists (users may want to see that a
    // saved item sold rather than have it silently disappear).
    const { data: rows, error: listingsError } = await supabase
      .from('listings')
      .select('*')
      .eq('status', 'active')
      .in('id', listingIds)
    if (listingsError) throw listingsError
    if (!rows || rows.length === 0) return []

    const sellerIds = [...new Set(rows.map((row) => row.seller_id))]
    const { data: sellers, error: sellersError } = await supabase
      .from('profiles')
      .select('*')
      .in('id', sellerIds)
    if (sellersError) throw sellersError

    const sellerById = new Map((sellers ?? []).map((seller) => [seller.id, seller]))
    const rowById = new Map(rows.map((row) => [row.id, row]))

    // Walk listingIds (already ordered by save recency) rather than rows, so
    // the result preserves save order instead of the `in (...)` query's order.
    // seller_id is a NOT NULL FK, so a missing seller means a broken
    // reference — skip rather than crash the whole list over one bad row.
    return listingIds.reduce<Listing[]>((acc, id) => {
      const row = rowById.get(id)
      const seller = row && sellerById.get(row.seller_id)
      if (row && seller) acc.push(toListing(row, seller, true))
      return acc
    }, [])
  },
  async supportsCourseCode(): Promise<boolean> {
    const { error } = await supabase.from('listings').select('course_code').limit(0)
    if (error?.code === '42703' || error?.code === 'PGRST204') return false
    if (error) throw asError(error)
    return true
  },

  async getCategoryCounts(): Promise<Record<string, number> | null> {
    const { data, error } = await supabase.rpc('listing_category_counts')
    if (missingSearchRpc(error)) return null
    if (error) throw asError(error)
    return Object.fromEntries((data ?? []).map(row => [row.category, row.item_count]))
  },

  // Use the ranked IDs from the RPC and hydrate them through the same
  // guest/signed-in listing reads as the feed. Retain RPC order and use its
  // row count for pagination if any listings disappear between the reads.
  async search(
    query: string,
    filters: ListingSearchFilters = {},
    currentUserId?: string,
    options: SearchOptions = {},
  ): Promise<ListingsPage> {
    const { limit = SEARCH_PAGE_SIZE, offset = 0 } = options
    const trimmed = query.trim().slice(0, 120)
    const viewerId = currentUserId ?? null
    const { data: matches, error: searchError } = await supabase.rpc('search_listings', {
      p_query: trimmed,
      p_categories: filters.categories,
      p_price_min: filters.priceMin,
      p_price_max: filters.priceMax,
      p_condition: filters.condition,
      p_sort: filters.sort,
      p_limit: limit,
      p_offset: offset,
    })

    if (!missingSearchRpc(searchError)) {
      if (searchError) throw asError(searchError)
      if (!matches?.length) return { items: [], rawCount: 0 }

      const { data, error } = await supabase.from('listings')
        .select(listingsSelect(viewerId))
        .eq('status', 'active')
        .in('id', matches.map(match => match.listing_id))
      if (error) throw asError(error)

      const hydrated = await toListingsPage(data, viewerId)
      const byId = new Map(hydrated.items.map(item => [item.id, item]))
      const items = matches.flatMap(match => {
        const item = byId.get(match.listing_id)
        if (!item) return []
        return [{ ...item, courseCode: item.category === 'Textbooks' ? match.course_code ?? undefined : undefined }]
      })
      return { items, rawCount: matches.length, fuzzy: matches[0].fuzzy }
    }

    // Older deployments can still serve the original listing reads until the
    // migration reaches them. Guest columns stay compatible with both schemas.
    let request = supabase
      .from('listings')
      .select(listingsSelect(viewerId))
      .eq('status', 'active')

    // Exclude the caller's own listings, same as the home feed (getAll): the
    // marketplace surfaces other people's items, so a seller shouldn't turn up
    // their own listing while browsing/searching. A guest has no owner to
    // exclude.
    if (viewerId) request = request.neq('seller_id', viewerId)

    if (trimmed) request = request.or(buildTextFilter(trimmed))
    if (filters.categories?.length) request = request.in('category', filters.categories)
    if (filters.priceMin != null || filters.priceMax != null) request = request.eq('is_trade', false)
    if (filters.priceMin != null) request = request.gte('price', filters.priceMin)
    if (filters.priceMax != null) request = request.lte('price', filters.priceMax)
    if (filters.condition) request = request.eq('condition', filters.condition)

    if (filters.sort === 'price_asc' || filters.sort === 'price_desc') {
      request = request.order('price', { ascending: filters.sort === 'price_asc' })
    }
    const { data, error } = await request
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + limit - 1)
    if (error) throw asError(error)

    return toListingsPage(data, viewerId)
  },
  // Not yet called anywhere — wiring the view-count bump into
  // ListingDetailScreen is AX-203's job. Goes through the increment_listing_views
  // RPC (0007) rather than a plain update(): listings_update_own (0002) scopes
  // UPDATE to the seller only, so a non-owner viewer's update() would silently
  // affect 0 rows under RLS instead of erroring — views would never increment
  // for anyone but the seller. The RPC is SECURITY DEFINER so any authenticated
  // viewer can bump the counter, the increment itself is a single atomic
  // `views = views + 1` in SQL rather than a racy read-then-write, and the RPC
  // skips the owner's own views server-side so a seller can't inflate their
  // count. Per-viewer dedup (one count per unique viewer) is AX-203's call.
  async incrementViews(id: string): Promise<void> {
    const { error } = await supabase.rpc('increment_listing_views', { listing_id: id })
    if (error) throw asError(error)
  },
  // AX-304: seller marks their own listing sold. RLS (listings_update_own) already
  // scopes UPDATE to the owner; the seller_id filter is explicit defense-in-depth
  // and keeps the call testable. soldFor is derived from price by toMyListing —
  // there is no separate sale-price column, so status is the only field to change.
  async markSold(listingId: string, sellerId: string): Promise<void> {
    const { error } = await supabase
      .from('listings')
      .update({ status: 'sold' })
      .eq('id', listingId)
      .eq('seller_id', sellerId)
    if (error) throw asError(error)
  },
  // AX-304: relist a sold item back to active.
  async relist(listingId: string, sellerId: string): Promise<void> {
    const { error } = await supabase
      .from('listings')
      .update({ status: 'active' })
      .eq('id', listingId)
      .eq('seller_id', sellerId)
    if (error) throw asError(error)
  },
  // AX-304: hard delete (roadmap "delete with confirm"). saved_listings/messages
  // cascade, notifications null out via the FKs in 0001. Orphaned storage images
  // are left as-is (storage GC is a separate pass).
  async deleteListing(listingId: string, sellerId: string): Promise<void> {
    const { error } = await supabase
      .from('listings')
      .delete()
      .eq('id', listingId)
      .eq('seller_id', sellerId)
    if (error) throw asError(error)
  },
  // 0021: low-risk edits (price/description/is_free/is_trade) go straight
  // through here regardless of engagement — those fields are never guarded.
  // A patch that also touches a scam-vector field (title/category/condition/
  // image_urls) only reaches here when the caller has already confirmed the
  // listing isn't engaged; guard_engaged_listing_edit (0021) is the real
  // authority and rejects the write server-side if that turns out to be
  // stale, surfacing as a thrown 'listing_edit_requires_review' error.
  async updateListing(
    listingId: string,
    sellerId: string,
    patch: Partial<UpdateListingInput>,
    previousPhotos?: string[],
  ): Promise<void> {
    const update = supabase.from('listings').update(patch)
      .eq('id', listingId).eq('seller_id', sellerId)
    if (!patch.image_urls || !previousPhotos) {
      const { error } = await update
      if (error) throw asError(error)
      return
    }
    const { data, error } = await update.select('image_urls, thumb_urls').single()
    if (error) throw asError(error)
    const prefix = `${sellerId}/${listingId}/`
    const paths = (urls: string[]) => urls.flatMap(url => {
      const path = url.split('/storage/v1/object/public/listing-images/')[1]?.split(/[?#]/)[0]
      return path?.startsWith(prefix) && /^[\w-]+\.jpg$/.test(path.slice(prefix.length)) ? [path] : []
    })
    const kept = new Set(paths([...data.image_urls, ...(data.thumb_urls ?? [])]))
    const removed = [...new Set(paths(previousPhotos))].filter(path => !kept.has(path))
    if (!removed.length) return

    // Older clients can still have a proposal referencing the previous photos.
    const pending = await supabase.from('listing_edit_requests')
      .select('proposed_image_urls, proposed_thumb_urls')
      .eq('listing_id', listingId).eq('requester_id', sellerId).eq('status', 'pending')
    if (pending.error || !pending.data) return
    for (const row of pending.data) {
      const urls = [...(row.proposed_image_urls ?? []), ...(row.proposed_thumb_urls ?? [])]
      for (const path of paths(urls)) kept.add(path)
    }
    const unused = removed.filter(path => !kept.has(path))
    if (unused.length) await StorageRepository.deleteListingImages(unused)
  },
  // 0021: UX-only client check — is the caller's listing already engaged
  // (saved or messaged about by someone else)? Determines whether
  // EditListingScreen offers a direct save or files a review request. The
  // guard_engaged_listing_edit trigger, not this call, is the real authority.
  async isEngaged(listingId: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('is_listing_engaged', {
      p_listing_id: listingId,
    })
    if (error) throw asError(error)
    return !!data
  },
}
