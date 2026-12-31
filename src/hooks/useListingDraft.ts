import { useEffect, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { useNavigation, usePreventRemove } from '@react-navigation/native'
import { useAuth } from '../context/AuthContext'
import { useListingForm, type ListingFormInitial } from '../components/listing/useListingForm'
import { normalizeCourseCode } from '../lib/courseCode'
import { parsePrice } from '../lib/formatPrice'
import { StorageRepository } from '../repositories/StorageRepository'
import { errorMessage } from '../lib/errors'
import { ListingRepository } from '../repositories/ListingRepository'
import { openDraft, uploadRecord, type ListingDraft } from '../repositories/ListingDraft'

export type LoadedDraft = ListingDraft & {
  alreadyPosted: (saved?: ListingFormInitial) => Promise<false | { changed: boolean }>
  discard: () => Promise<void>
}

async function loadDraft(userId: string, active: () => boolean): Promise<LoadedDraft> {
  const draft = await openDraft(userId)
  const record = uploadRecord(userId, draft.id)
  async function alreadyPosted(saved = draft.initial) {
    if (!saved) return false
    const upload = await record.read()
    if (!upload) return false
    const listing = await ListingRepository.findOwned(userId, draft.id)
    if (!listing) return false
    // A lost response can be followed by edits and "Keep draft". Compare
    // persisted fields too, including reordered photos across iOS launches.
    const names = (uris: string[]) => JSON.stringify(uris.map(uri => uri.split('/').pop()))
    const changed = saved.title?.trim() !== listing.title ||
      (saved.description ?? '').trim() !== (listing.description ?? '') ||
      (saved.category === 'Textbooks' && normalizeCourseCode(saved.courseCode ?? '') !== (listing.course_code ?? null)) ||
      (saved.pickup ?? '').trim() !== (listing.pickup ?? '') ||
      !!saved.isFree !== !!listing.is_free || !!saved.isTrade !== !!listing.is_trade ||
      (!saved.isFree && !saved.isTrade && parsePrice(saved.price ?? '') !== listing.price) ||
      saved.condition !== listing.condition || saved.category !== listing.category ||
      names((saved.photos ?? []).map(photo => photo.uri)) !== names(upload.sources) ||
      JSON.stringify(upload.urls) !== JSON.stringify(listing.image_urls)
    return { changed }
  }
  async function discard() {
    const batch = await record.read()
    const live = batch && await ListingRepository.findOwned(userId, draft.id)
    if (batch?.paths.length && !live) {
      await record.write({ ...batch, sources: [] })
      await StorageRepository.removeDraftImages(batch.paths)
    }
    await draft.clear()
    if (live && active()) notifyPosted(false)
  }
  // A connection failure keeps the saved draft and defers this check to Post.
  const posted = await alreadyPosted().catch(() => null)
  if (posted && active()) {
    await draft.startFresh(posted.changed ? draft.initial : undefined)
    if (active()) notifyPosted(posted.changed)
    return loadDraft(userId, active)
  }
  return { ...draft, alreadyPosted, discard }
}

export function notifyPosted(edited: boolean) {
  Alert.alert('Already posted', edited
    ? 'Your earlier listing is live. Check this new draft before posting it separately.'
    : 'Your earlier listing is live. You can edit it in My listings.')
}

export function useListingDraft() {
  const { user } = useAuth()
  const [draft, setDraft] = useState<LoadedDraft>()
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!user) return
    let active = true
    setDraft(undefined)
    setError(undefined)
    loadDraft(user.id, () => active).then(
      value => { if (active) setDraft(value) },
      reason => { if (active) setError(errorMessage(reason)) },
    )
    return () => { active = false }
  }, [user?.id, attempt])
  return { draft, error, retry: () => setAttempt(n => n + 1) }
}

function listingFields(form: ReturnType<typeof useListingForm>) {
  const { title, description, courseCode, price, category, condition, isFree, isTrade, pickup, photos } = form
  return { title, description, courseCode, price, category, condition, isFree, isTrade, pickup, photos }
}

export function useEditClose(form: ReturnType<typeof useListingForm>, saving: boolean) {
  const navigation = useNavigation()
  const snapshot = JSON.stringify(listingFields(form))
  const original = useRef(snapshot)
  const saved = useRef(false)
  usePreventRemove(saving || original.current !== snapshot, ({ data }) => {
    const leave = () => navigation.dispatch(data.action)
    if (saved.current) return leave()
    if (saving) return
    Alert.alert('Discard changes?', 'Your changes have not been saved.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: leave },
    ])
  })
  return () => {
    saved.current = true
    navigation.goBack()
  }
}

export function useDraftForm(draft: LoadedDraft, supportsCourseCode: boolean) {
  const navigation = useNavigation()
  const form = useListingForm(draft.initial, supportsCourseCode)
  const busy = useRef(false)
  const [discarding, setDiscarding] = useState(false)
  const done = useRef(false)
  const fields = listingFields(form)
  const snapshot = JSON.stringify(fields)
  const original = useRef(snapshot)
  const changed = useRef(!!draft.initial)
  if (original.current !== snapshot) changed.current = true
  const dirty = changed.current
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (!dirty || done.current) return
    draft.save(fields).then(() => setError(undefined), e => setError(errorMessage(e)))
  }, [snapshot, dirty, draft])

  usePreventRemove(dirty, ({ data }) => {
    const leave = () => navigation.dispatch(data.action)
    if (done.current) return leave()
    if (busy.current) return
    Alert.alert('Close listing?', error ?? 'Your draft will be here when you come back.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Keep draft', onPress: () => {
        void draft.save(fields).then(leave, e => Alert.alert("Couldn't save draft", errorMessage(e)))
      } },
      { text: 'Discard', style: 'destructive', onPress: () => {
        busy.current = true
        setDiscarding(true)
        void draft.discard().then(leave, e => {
          busy.current = false
          setDiscarding(false)
          Alert.alert("Couldn't discard draft", errorMessage(e) + ' You can choose Keep draft and discard it later.')
        })
      } },
    ])
  })
  return { form, fields, busy, done, error, discarding }
}
