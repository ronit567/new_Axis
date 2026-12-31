import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ListingRepository, type UpdateListingInput } from '../repositories/ListingRepository'
import { StorageRepository, type LocalPhoto } from '../repositories/StorageRepository'
import { useAuth } from '../context/AuthContext'
import { invalidateAfterListingMutation } from './useListings'

// 0021: EditListingScreen's photo grid mixes photos already live in storage
// (isLocal: false, uri is the public URL) with newly-picked device photos
// (isLocal: true, uri is a local file:// / content:// uri) in one ordered
// list — the same shape PhotoPicker renders either kind from. Remote photos
// also carry their existing thumb URL (0023) so a reorder/remove keeps
// image_urls and thumb_urls index-aligned without re-uploading anything.
export type EditablePhoto = LocalPhoto & {
  isLocal: boolean
  thumbUri?: string
  // Present only on freshly-picked create-flow photos: the uncropped source
  // the optional crop step always starts from, so re-crops never compound
  // quality loss. Absent on remote photos prefilled into the edit flow.
  original?: { uri: string; width: number; height: number }
}

export type ResolvedListingPhotos = {
  imageUrls: string[]
  thumbUrls: string[]
  rollbackRejected: (error: unknown) => Promise<void>
}

// Splits a mixed photo list, uploads only the local entries (via the
// timestamped-filename edit path — never the index-named create path, so an
// in-progress edit can't collide with a still-live original), and re-merges
// into the final ordered URL arrays the DB expects for image_urls/thumb_urls.
export async function resolveListingPhotos(
  sellerId: string,
  listingId: string,
  photos: EditablePhoto[],
): Promise<ResolvedListingPhotos> {
  const localPhotos = photos.filter((p) => p.isLocal)
  const uploaded =
    localPhotos.length > 0
      ? await StorageRepository.uploadListingImageAdditions(sellerId, listingId, localPhotos)
      : { urls: [], thumbUrls: [], paths: [] }

  const imageUrls: string[] = []
  const thumbUrls: string[] = []
  let i = 0
  for (const p of photos) {
    if (p.isLocal) {
      imageUrls.push(uploaded.urls[i])
      thumbUrls.push(uploaded.thumbUrls[i])
      i += 1
    } else {
      imageUrls.push(p.uri)
      // A kept remote photo without a thumb (pre-0023 row) persists its
      // detail URL as the thumb — same degradation the mapper applies.
      thumbUrls.push(p.thumbUri ?? p.uri)
    }
  }
  return {
    imageUrls, thumbUrls,
    async rollbackRejected(error) {
      // A lost response may mean the listing or review request already
      // references these photos. Roll back only a definite database rejection.
      const code = (error as { code?: string } | null)?.code
      if (uploaded.paths.length && code && /^(23...|42501|P000[12])$/.test(code)) {
        await StorageRepository.deleteListingImages(uploaded.paths)
      }
    },
  }
}

export type UpdateListingMutationInput = {
  listingId: string
  // Only the fields that changed. image_urls is present only when the photo set
  // changed, already uploaded by the caller (resolveListingPhotos).
  patch: Partial<UpdateListingInput>
  previousPhotos?: string[]
}

// EditListingScreen's Save action. Every field can change at any time; when other
// people have saved the listing or messaged about it, the server marks it as
// edited and tells them (0062).
export function useUpdateListing() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['updateListing'],
    mutationFn: async ({ listingId, patch, previousPhotos }: UpdateListingMutationInput) => {
      if (!user) throw new Error('Not signed in')

      await ListingRepository.updateListing(listingId, user.id, patch, previousPhotos)
    },
    onSuccess: (_data, { listingId }) => {
      if (!user) return
      invalidateAfterListingMutation(queryClient, user.id, listingId)
    },
  })
}

// A photo set changed only if the count differs or any entry is either a
// newly-picked local photo or a kept remote photo whose URL moved position —
// image_urls equality is order-sensitive (0021).
export function photosChanged(photos: EditablePhoto[], original: string[]): boolean {
  if (photos.length !== original.length) return true
  return photos.some((p, i) => p.isLocal || p.uri !== original[i])
}
