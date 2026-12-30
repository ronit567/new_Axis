import { useEffect, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { useNavigation, usePreventRemove } from '@react-navigation/native'
import { useAuth } from '../context/AuthContext'
import { useListingForm } from '../components/listing/useListingForm'
import { errorMessage } from '../lib/errors'
import { ListingRepository } from '../repositories/ListingRepository'
import { openDraft, uploadRecord, type ListingDraft } from '../repositories/ListingDraft'

async function loadDraft(userId: string, active: () => boolean) {
  const draft = await openDraft(userId)
  let needsCheck = !!draft.initial && !!await uploadRecord(userId, draft.id).read()
  async function alreadyPosted() {
    if (!needsCheck) return false
    const listing = await ListingRepository.findOwned(userId, draft.id)
    if (!listing) needsCheck = false
    return !!listing
  }
  // A connection failure keeps the saved draft and defers this check to Post.
  if (await alreadyPosted().catch(() => false) && active()) {
    await draft.clear()
    return { ...await openDraft(userId), alreadyPosted: async () => false }
  }
  return { ...draft, alreadyPosted }
}

export type LoadedDraft = Awaited<ReturnType<typeof loadDraft>>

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
  const { title, description, price, category, condition, isFree, isTrade, pickup, photos } = form
  return { title, description, price, category, condition, isFree, isTrade, pickup, photos }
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

export function useDraftForm(draft: ListingDraft) {
  const navigation = useNavigation()
  const form = useListingForm(draft.initial)
  const busy = useRef(false)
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
        void draft.clear().then(leave, e => Alert.alert("Couldn't discard draft", errorMessage(e)))
      } },
    ])
  })
  return { form, fields, busy, done, error, edited: original.current !== snapshot }
}
