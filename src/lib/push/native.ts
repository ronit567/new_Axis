// The one place the app touches the native notification modules.
//
// Everything else (lifecycle, Settings, the tap coordinator) goes through these
// functions, so it can be tested with plain fakes and never has to know which
// Expo module answers which question. The modules are required lazily: this
// file is imported (via the lifecycle) by QueryProvider, and loading native
// notification code just to sign out would be wasted work at startup and in
// every test that touches auth.
//
// Nothing here ever asks for permission by itself. requestPermission() runs
// only from an explicit user action (Settings, or the optional invitation).

import { Linking, Platform } from 'react-native'
import type * as ExpoNotifications from 'expo-notifications'
import type * as ExpoDevice from 'expo-device'
import type ExpoConstants from 'expo-constants'

export type PushPlatform = 'ios' | 'android'

export type PushPermission = {
  status: 'granted' | 'denied' | 'undetermined'
  // False once the OS will no longer show its prompt (iOS after one answer,
  // Android after repeated denials). The only way forward is system Settings.
  canAskAgain: boolean
}

// A tapped notification, reduced to what the app routes on.
export type PushResponse = {
  // The notification request identifier, used to deduplicate a cold-start
  // response that is also delivered to the listener.
  id: string
  isDefaultAction: boolean
  data: unknown
}

// Android shows a notification only on a channel that already exists on the
// device. The worker sends every message push on this one.
export const MESSAGES_CHANNEL_ID = 'messages'

function notifications(): typeof ExpoNotifications {
  return require('expo-notifications') as typeof ExpoNotifications
}

function device(): typeof ExpoDevice {
  return require('expo-device') as typeof ExpoDevice
}

function constants(): typeof ExpoConstants {
  return (require('expo-constants') as { default: typeof ExpoConstants }).default
}

export function pushPlatform(): PushPlatform | null {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null
}

// Push tokens exist only on real hardware (simulators cannot register with
// APNs, and the Expo docs gate on the same check).
export function isPushSupported(): boolean {
  if (!pushPlatform()) return false
  try {
    return device().isDevice
  } catch {
    return false
  }
}

// The app already has a foreground surface for new messages: the realtime
// banner (NotificationBannerContext). A push that arrives while Axis is open
// is therefore presented silently by the OS, never as a second banner.
export function configureForegroundPresentation(): void {
  if (!pushPlatform()) return
  try {
    notifications().setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    })
  } catch {
    // A build without the native module (e.g. an old dev client) simply has
    // no push; the app must still start.
  }
}

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return
  const N = notifications()
  await N.setNotificationChannelAsync(MESSAGES_CHANNEL_ID, {
    name: 'Messages',
    importance: N.AndroidImportance.HIGH,
  })
}

function toPermission(result: ExpoNotifications.NotificationPermissionsStatus): PushPermission {
  const iosStatus = result.ios?.status
  const N = notifications()
  // Provisional / ephemeral authorization still delivers (quietly).
  if (
    result.granted ||
    iosStatus === N.IosAuthorizationStatus.PROVISIONAL ||
    iosStatus === N.IosAuthorizationStatus.EPHEMERAL
  ) {
    return { status: 'granted', canAskAgain: result.canAskAgain }
  }
  if (result.status === 'denied') return { status: 'denied', canAskAgain: result.canAskAgain }
  return { status: 'undetermined', canAskAgain: result.canAskAgain }
}

export async function getPermission(): Promise<PushPermission> {
  if (!isPushSupported()) return { status: 'denied', canAskAgain: false }
  return toPermission(await notifications().getPermissionsAsync())
}

// Shows the OS prompt. Callers explain why first; see SettingsScreen and
// lib/push/invitation.ts.
export async function requestPermission(): Promise<PushPermission> {
  if (!isPushSupported()) return { status: 'denied', canAskAgain: false }
  // Android 13+ shows its prompt only once a channel exists.
  await ensureAndroidChannel()
  return toPermission(
    await notifications().requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: false },
    }),
  )
}

export async function getExpoPushToken(): Promise<string> {
  const C = constants()
  const projectId: unknown = C.expoConfig?.extra?.eas?.projectId ?? C.easConfig?.projectId
  if (typeof projectId !== 'string' || !projectId) {
    throw new Error('push: no EAS projectId in the app config')
  }
  await ensureAndroidChannel()
  const { data } = await notifications().getExpoPushTokenAsync({ projectId })
  return data
}

// Fires when APNs/FCM rotates the device token. The Expo token is derived from
// it, so the listener re-registers rather than using the raw value.
export function addTokenChangeListener(onChange: () => void): () => void {
  if (!pushPlatform()) return () => {}
  try {
    const sub = notifications().addPushTokenListener(() => onChange())
    return () => sub.remove()
  } catch {
    return () => {}
  }
}

function toResponse(response: ExpoNotifications.NotificationResponse): PushResponse {
  return {
    id: response.notification.request.identifier,
    isDefaultAction:
      response.actionIdentifier === notifications().DEFAULT_ACTION_IDENTIFIER,
    data: response.notification.request.content.data,
  }
}

export function addResponseListener(onResponse: (response: PushResponse) => void): () => void {
  if (!pushPlatform()) return () => {}
  try {
    const sub = notifications().addNotificationResponseReceivedListener((r) =>
      onResponse(toResponse(r)),
    )
    return () => sub.remove()
  } catch {
    return () => {}
  }
}

// The tap that launched the app from a killed state, if any.
export function getLastResponse(): PushResponse | null {
  if (!pushPlatform()) return null
  try {
    const last = notifications().getLastNotificationResponse()
    return last ? toResponse(last) : null
  } catch {
    return null
  }
}

export function clearLastResponse(): void {
  if (!pushPlatform()) return
  try {
    notifications().clearLastNotificationResponse()
  } catch {
    // nothing to clear
  }
}

export async function openSystemSettings(): Promise<void> {
  await Linking.openSettings()
}
