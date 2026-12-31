const LISTING_PAGE = 'https://dataaxis.org/listing/'
const LISTING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function listingShareUrl(listingId: string): string {
  return `${LISTING_PAGE}?id=${encodeURIComponent(listingId)}`
}

export function listingIdFromUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (url.origin !== 'https://dataaxis.org' || url.username || url.password) return null
    if (url.pathname !== '/listing/' && url.pathname !== '/listing') return null
    const ids = url.searchParams.getAll('id')
    return ids.length === 1 && LISTING_ID.test(ids[0]) ? ids[0].toLowerCase() : null
  } catch {
    return null
  }
}
