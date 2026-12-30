import { useEffect, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { useNavigation, usePreventRemove } from '@react-navigation/native'
import { useAuth } from '../context/AuthContext'
import { useListingForm } from '../components/listing/useListingForm'
import { errorMessage } from '../lib/errors'
import { openDraft, type ListingDraft } from '../repositories/ListingDraft'

export function useListingDraft() {
  const { user } = useAuth()
  const [draft, setDraft] = useState<ListingDraft>()
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!user) return
    let active = true
    setError(undefined)
    openDraft(user.id).then(
      value => { if (active) setDraft(value) },
      reason => { if (active) setError(errorMessage(reason)) },
    )
    return () => { active = false }
  }, [user?.id, attempt])
  return { draft, error, retry: () => setAttempt(n => n + 1) }
}

export function useDraftForm(draft: ListingDraft) {
  const navigation = useNavigation()
  const form = useListingForm(draft.initial)
  const busy = useRef(false)
  const done = useRef(false)
  const { title, description, price, category, condition, isFree, isTrade, pickup, photos } = form
  const fields = { title, description, price, category, condition, isFree, isTrade, pickup, photos }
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
  return { form, fields, busy, done, error }
}
