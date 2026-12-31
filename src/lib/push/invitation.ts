// Asking for notification permission, always with an explanation first.
//
// Axis never shows the OS prompt at launch. There are two ways to it:
//   * Settings > Notifications, the full path (SettingsScreen);
//   * invitePushPermission(), an optional one-time nudge a screen may call
//     right after the user's first sent message or posted listing — the
//     moment a reply is something they are actually waiting for.
//
// Both show the same explanation before the OS prompt. The invitation is shown
// at most once per install, only to a signed-in account (never a guest), and
// only while the OS would still show its prompt.

import { Alert } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { getPermission, isPushSupported, requestPermission } from './native'
import { pushLifecycle } from './lifecycle'

export const PUSH_EXPLANATION = {
  title: 'Turn on notifications?',
  body:
    'Axis will let you know when someone sends you a message. A notification ' +
    'only says you have a new message — never who sent it or what it says. You ' +
    'can turn them off any time in Settings.',
} as const

const INVITED_KEY = 'axis.push.invited.v1'

export type InvitationTrigger = 'message' | 'listing'

const INVITE_TITLE: Record<InvitationTrigger, string> = {
  message: 'Know when they reply',
  listing: 'Know when buyers message you',
}

// Resolves once the invitation has been shown or skipped; never rejects.
export async function invitePushPermission(trigger: InvitationTrigger, expectedUserId?: string): Promise<void> {
  try {
    const owner = pushLifecycle.currentSession()
    if (typeof owner !== 'string') return
    if (expectedUserId && owner !== expectedUserId) return
    if (!isPushSupported()) return
    const permission = await getPermission()
    if (permission.status !== 'undetermined' || !permission.canAskAgain) return
    if (await AsyncStorage.getItem(INVITED_KEY)) return
    await AsyncStorage.setItem(INVITED_KEY, String(Date.now()))
    if (pushLifecycle.currentSession() !== owner) return

    Alert.alert(INVITE_TITLE[trigger], PUSH_EXPLANATION.body, [
      { text: 'Not now', style: 'cancel' },
      {
        text: 'Turn on',
        onPress: () => {
          if (pushLifecycle.currentSession() !== owner) return
          requestPermission()
            .then((result) => {
              if (result.status === 'granted') void pushLifecycle.sync()
            })
            .catch(() => undefined)
        },
      },
    ])
  } catch {
    // An invitation is optional; failing to show one is not an error.
  }
}
