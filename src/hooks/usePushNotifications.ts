import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../context/AuthContext'
import { useCurrentProfile } from './useProfile'
import { queryKeys } from './queryKeys'
import { PushRepository, type MessagePushTarget } from '../repositories/PushRepository'
import { pushLifecycle, type PushSessionState } from '../lib/push/lifecycle'
import {
  addResponseListener,
  addTokenChangeListener,
  clearLastResponse,
  getLastResponse,
  getPermission,
  isPushSupported,
  openSystemSettings,
  requestPermission,
  type PushPermission,
} from '../lib/push/native'
import { createTapCoordinator, type TapCoordinator } from '../lib/push/tapCoordinator'
import { navigationRef } from '../lib/navigation'
import { isRetryableError, MAX_QUERY_RETRIES, retryDelayMs } from '../lib/retryPolicy'
import type { RootStackParamList } from '../types'

// What the push lifecycle should treat as "the account on this device". Only a
// signed-in account whose profile has loaded counts: a user still in
// onboarding has no profile row, and the registration RPC requires one.
// Loading states are `undefined` so nothing is detached while auth restores.
function usePushSessionState(): PushSessionState {
  const { loading, isSignedIn, user } = useAuth()
  const { data: profile } = useCurrentProfile()
  if (loading) return undefined
  if (!isSignedIn || !user) return null
  if (!profile) return undefined
  return user.id
}

/**
 * Root-level: keeps this device's registration in step with the session, the
 * OS permission and the push token. Mounted once (App.tsx). Never prompts.
 */
export function usePushRegistration(): void {
  const state = usePushSessionState()
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    pushLifecycle.setSession(state)
    if (state !== undefined) void pushLifecycle.sync()
  }, [state])

  useEffect(() => {
    // Foreground: permission may have changed in system Settings, and a
    // revoke that failed offline gets another try.
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return
      pushLifecycle.setSession(stateRef.current)
      if (stateRef.current !== undefined) void pushLifecycle.sync()
    })
    const removeTokenListener = addTokenChangeListener(() => {
      if (typeof stateRef.current === 'string') void pushLifecycle.sync()
    })
    return () => {
      appState.remove()
      removeTokenListener()
    }
  }, [])
}

// The signed-in group is mounted (it is the only one that registers Chat and
// Notifications) and the container can take actions.
function signedInNavigatorReady(): boolean {
  if (!navigationRef.isReady()) return false
  const routeNames = navigationRef.getRootState()?.routeNames ?? []
  return routeNames.includes('Chat') && routeNames.includes('Notifications')
}

function openChat(target: MessagePushTarget): void {
  if (!navigationRef.isReady()) return
  const route = navigationRef.getCurrentRoute()
  if (route?.name === 'Chat') {
    const params = route.params as RootStackParamList['Chat'] | undefined
    if (params?.partnerId === target.partnerId && (params?.listingId ?? null) === target.listingId) {
      return
    }
  }
  navigationRef.navigate('Chat', {
    listingId: target.listingId,
    partnerId: target.partnerId,
    partner: target.partner,
    listingTitle: target.listingTitle,
    listingPrice: target.listingPrice,
  })
}

/**
 * Root-level: routes a tapped push (cold start or warm) to its Chat thread, or
 * to Notifications when the thread cannot be resolved (deleted, blocked).
 * Waits for auth, the profile and the signed-in navigator; ignores pushes for
 * any account but the signed-in one.
 */
export function usePushTapRouting(): void {
  const { loading, isSignedIn, user } = useAuth()
  const queryClient = useQueryClient()
  const { data: profile } = useCurrentProfile()
  const readyUserId = !loading && isSignedIn && user && profile ? user.id : null

  const { mutate: acknowledgeListingNotification } = useMutation({
    mutationFn: ({ notificationId, userId }: { notificationId: string; userId: string }) =>
      PushRepository.acknowledgeListingNotification(notificationId, userId),
    retry: (failureCount, error) => failureCount < MAX_QUERY_RETRIES && isRetryableError(error),
    retryDelay: attempt => retryDelayMs(attempt),
    onSuccess: (_result, { userId }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications(userId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.unreadNotificationCount(userId) })
    },
  })
  const acknowledgeRef = useRef(acknowledgeListingNotification)
  acknowledgeRef.current = acknowledgeListingNotification

  const coordinatorRef = useRef<TapCoordinator | null>(null)
  if (!coordinatorRef.current) {
    coordinatorRef.current = createTapCoordinator({
      resolve: async (payload, userId) => {
        if (payload.type === 'message') return PushRepository.resolveMessageTarget(payload.messageId, userId)
        const listingId = await PushRepository.resolveListingTarget(payload.notificationId, userId)
        return listingId ? { open: 'listing', listingId, notificationId: payload.notificationId } : null
      },
      openChat,
      openListing: ({ listingId, notificationId }, userId) => {
        if (!signedInNavigatorReady()) return
        void queryClient.invalidateQueries({ queryKey: queryKeys.listing(listingId), exact: true })
        navigationRef.navigate('ListingDetail', { listingId })
        acknowledgeRef.current({ notificationId, userId })
      },
      openFallback: () => {
        if (navigationRef.isReady()) navigationRef.navigate('Notifications')
      },
      consumed: clearLastResponse,
    })
  }
  const coordinator = coordinatorRef.current

  const publish = useCallback(() => {
    coordinator.update({
      authResolved: !loading,
      readyUserId,
      navigatorReady: signedInNavigatorReady(),
    })
  }, [coordinator, loading, readyUserId])
  const publishRef = useRef(publish)
  publishRef.current = publish

  useEffect(() => {
    publish()
  }, [publish])

  useEffect(() => {
    const offState = navigationRef.addListener('state', () => publishRef.current())
    const offReady = navigationRef.addListener('ready', () => publishRef.current())
    return () => {
      offState()
      offReady()
    }
  }, [])

  useEffect(() => {
    const last = getLastResponse()
    if (last) coordinator.receive(last)
    return addResponseListener((response) => coordinator.receive(response))
  }, [coordinator])
}

/**
 * Settings > Notifications: OS permission state, the explicit enable path, and
 * the server-side message-push preference.
 */
export function usePushSettings() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const supported = isPushSupported()
  const [permission, setPermission] = useState<PushPermission | null>(null)

  const refreshPermission = useCallback(async () => {
    if (!supported) return
    try {
      setPermission(await getPermission())
    } catch {
      setPermission(null)
    }
  }, [supported])

  useEffect(() => {
    void refreshPermission()
    // Coming back from system Settings is the usual way this changes.
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refreshPermission()
    })
    return () => sub.remove()
  }, [refreshPermission])

  const userId = user?.id ?? ''
  const preferenceKey = queryKeys.pushPreferences(userId)
  const preference = useQuery({
    queryKey: preferenceKey,
    queryFn: () => PushRepository.getMessagePushEnabled(userId),
    enabled: !!user,
  })

  const savedListingKey = queryKeys.savedListingPushPreference(userId)
  const savedListingPreference = useQuery({
    queryKey: savedListingKey,
    queryFn: () => PushRepository.getSavedListingPushEnabled(userId),
    enabled: !!user,
  })
  const setSavedListingPreference = useMutation({
    mutationFn: (enabled: boolean) => PushRepository.setSavedListingPushEnabled(enabled),
    onMutate: async enabled => {
      await queryClient.cancelQueries({ queryKey: savedListingKey, exact: true })
      const previous = queryClient.getQueryData<boolean | null>(savedListingKey)
      queryClient.setQueryData(savedListingKey, enabled)
      return { previous }
    },
    onError: (_error, _enabled, snapshot) => {
      queryClient.setQueryData(savedListingKey, snapshot?.previous)
    },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: savedListingKey, exact: true }) },
  })

  const setPreference = useMutation({
    mutationFn: (enabled: boolean) => PushRepository.setMessagePushEnabled(enabled),
    onMutate: async (enabled) => {
      await queryClient.cancelQueries({ queryKey: preferenceKey })
      const previous = queryClient.getQueryData<boolean>(preferenceKey)
      queryClient.setQueryData(preferenceKey, enabled)
      return { previous }
    },
    onError: (_error, _enabled, context) => {
      queryClient.setQueryData(preferenceKey, context?.previous)
      queryClient.invalidateQueries({ queryKey: preferenceKey })
    },
  })

  // Shows the OS prompt; the caller has already explained why.
  const requestEnable = useCallback(async (): Promise<PushPermission> => {
    const result = await requestPermission()
    setPermission(result)
    if (result.status === 'granted') {
      void pushLifecycle.sync()
      if (preference.data === false) setPreference.mutate(true)
    }
    return result
  }, [preference.data, setPreference])

  return {
    supported,
    permission,
    messagesEnabled: preference.data,
    savedListingsEnabled: savedListingPreference.data,
    savedListingPreferenceError: savedListingPreference.isError,
    retrySavedListingPreference: savedListingPreference.refetch,
    setSavedListingsEnabled: setSavedListingPreference.mutateAsync,
    savingSavedListingPreference: setSavedListingPreference.isPending,
    preferenceLoading: preference.isLoading,
    preferenceError: preference.isError,
    retryPreference: preference.refetch,
    setMessagesEnabled: setPreference.mutateAsync,
    savingPreference: setPreference.isPending,
    requestEnable,
    openSystemSettings,
  }
}
