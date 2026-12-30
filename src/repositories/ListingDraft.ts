import { requireNativeModule } from 'expo'
import * as Crypto from 'expo-crypto'
import type { ListingFormInitial } from '../components/listing/useListingForm'
import type { UploadedListingImages } from './StorageRepository'

// Expo ships the file module. Keep the small native surface used here local.
type DraftFiles = {
  documentDirectory: string
  makeDirectoryAsync(uri: string, options: { intermediates: boolean }): Promise<void>
  copyAsync(options: { from: string; to: string }): Promise<void>
  deleteAsync(uri: string, options: { idempotent: boolean }): Promise<void>
}

function storage(): typeof import('@react-native-async-storage/async-storage').default {
  return require('@react-native-async-storage/async-storage').default
}

function directory(id: string) {
  const files = requireNativeModule<DraftFiles>('ExponentFileSystem')
  const path = files.documentDirectory.replace(/\/?$/, '/') + 'listing-' + id + '/'
  return { files, path }
}

type Upload = UploadedListingImages & { sources: string[] }

export function uploadRecord(userId: string, id: string) {
  const key = 'listing-upload:' + userId + ':' + id
  return {
    async read(): Promise<Upload | null> {
      const raw = await storage().getItem(key)
      return raw ? JSON.parse(raw) : null
    },
    write: (value: Upload) => storage().setItem(key, JSON.stringify(value)),
    clear: () => storage().removeItem(key),
  }
}

export async function openDraft(userId: string) {
  const key = 'listing-draft:' + userId
  const raw = await storage().getItem(key)
  const { id, initial }: { id: string; initial?: ListingFormInitial } = raw
    ? JSON.parse(raw) : { id: Crypto.randomUUID() }
  return makeDraft(userId, id, initial)
}

function makeDraft(userId: string, id: string, initial?: ListingFormInitial) {
  const key = 'listing-draft:' + userId
  // iOS may change the application container path between launches.
  for (const photo of initial?.photos ?? []) {
    for (const image of [photo, photo.original]) {
      if (image) image.uri = directory(id).path + image.uri.split('/').pop()
    }
  }
  const copies = new Map<string, string>()
  let tail = Promise.resolve()

  async function keep(uri: string) {
    const { files, path } = directory(id)
    if (uri.startsWith(path)) return uri
    const previous = copies.get(uri)
    if (previous) return previous
    await files.makeDirectoryAsync(path, { intermediates: true })
    const to = path + Crypto.randomUUID() + (uri.match(/\.[a-z0-9]+$/i)?.[0] ?? '.jpg')
    await files.copyAsync({ from: uri, to })
    copies.set(uri, to)
    return to
  }

  // Queue checkpoints so a slower photo copy can't undo a later edit or discard.
  function save(fields: ListingFormInitial) {
    const next = tail.then(async () => {
      const photos = []
      for (const photo of fields.photos ?? []) {
        const uri = await keep(photo.uri)
        const original = photo.original && { ...photo.original, uri: await keep(photo.original.uri) }
        photos.push({ ...photo, uri, original })
      }
      await storage().setItem(key, JSON.stringify({ id, initial: { ...fields, photos } }))
      return photos
    })
    tail = next.then(() => undefined, () => undefined)
    return next
  }

  async function removeFiles() {
    await uploadRecord(userId, id).clear()
    const { files, path } = directory(id)
    await files.deleteAsync(path, { idempotent: true }).catch(() => undefined)
  }

  async function clear() {
    await tail
    await storage().removeItem(key)
    await removeFiles()
  }

  async function startFresh(fields?: ListingFormInitial) {
    if (fields) {
      await tail
      // Copy the local photos before retiring their old directory.
      await makeDraft(userId, Crypto.randomUUID()).save(fields)
      await removeFiles()
    } else {
      await clear()
    }
  }

  return { id, initial, save, clear, startFresh }
}

export type ListingDraft = Awaited<ReturnType<typeof openDraft>>
