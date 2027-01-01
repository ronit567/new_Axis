import { errorMessage } from '../lib/errors';
import { useState, ComponentProps, type ReactNode } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Modal,
  TextInput,
  Alert,
  Linking,
  KeyboardAvoidingView,
  Platform,
  Switch,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import { RootStackParamList } from '../types';
import PressableScale from '../components/PressableScale';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import { fieldStyles } from '../components/listing/fieldStyles';
import { usePushSettings } from '../hooks/usePushNotifications';
import { PUSH_EXPLANATION } from '../lib/push/invitation';
import { useAuth } from '../context/AuthContext';
import { useDeleteAccount } from '../hooks/useProfile';
import { haptics } from '../lib/haptics';
import { DIALOG_MAX_WIDTH } from '../lib/layout';
import { SUPPORT_EMAIL } from '../constants/contact';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

type IoniconsName = ComponentProps<typeof Ionicons>['name'];

function RowItem({ icon, label, onPress, danger, value }: {
  icon: IoniconsName;
  label: string;
  onPress?: () => void;
  value?: string;
  danger?: boolean;
}) {
  if (!onPress) {
    return (
      <View style={styles.row}>
        <Ionicons name={icon} size={20} color={COLORS.textSecondary} />
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowValue}>{value}</Text>
      </View>
    );
  }
  return (
    <PressableScale
      style={styles.row}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      scaleTo={0.98}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {({ pressed }) => (
        <>
          <Ionicons name={pressed ? icon.replace(/-outline$/, '') as IoniconsName : icon}
            size={20} color={danger ? COLORS.error : COLORS.textSecondary} />
          <Text style={[styles.rowLabel, danger && styles.danger]}>{label}</Text>
          {value && <Text style={styles.rowValue}>{value}</Text>}
          <Ionicons name="chevron-forward" size={18} color={danger ? COLORS.error : COLORS.textMuted} />
        </>
      )}
    </PressableScale>
  );
}

function NotificationsSection() {
  const push = usePushSettings();

  const startEnable = () => {
    Alert.alert(PUSH_EXPLANATION.title, PUSH_EXPLANATION.body, [
      { text: 'Not now', style: 'cancel' },
      {
        text: 'Continue',
        onPress: () => {
          push.requestEnable().catch(() => {
            Alert.alert('Notifications', 'Could not turn on notifications. Please try again.');
          });
        },
      },
    ]);
  };

  const openSettings = () => {
    push.openSystemSettings().catch(() => {
      Alert.alert('Notifications', 'Open your device Settings and allow notifications for Axis.');
    });
  };

  const toggleMessages = (enabled: boolean) => {
    push.setMessagesEnabled(enabled).catch(() => {
      Alert.alert('Notifications', "Couldn't save that change. Check your connection and try again.");
    });
  };

  const toggleSavedListings = (enabled: boolean) => {
    push.setSavedListingsEnabled(enabled).catch(() => {
      Alert.alert('Notifications', "Couldn't save that change. Check your connection and try again.");
    });
  };

  let body: ReactNode;
  let footnote: string | null = null;

  if (!push.supported) {
    body = <RowItem icon="notifications-outline" label="Notifications" value="Not available here" />;
    footnote = 'Notifications need the Axis app on a phone or tablet.';
  } else if (!push.permission) {
    body = <RowItem icon="notifications-outline" label="Notifications" value="…" />;
  } else if (push.permission.status === 'granted') {
    body = (
      <View style={styles.row}>
        <View style={styles.notificationLabel}>
          <Ionicons name="chatbubble-ellipses-outline" size={16} color={COLORS.primary} />
          <Text style={styles.rowLabel}>Message notifications</Text>
        </View>
        <Switch
          value={push.messagesEnabled ?? true}
          onValueChange={toggleMessages}
          disabled={push.preferenceLoading || push.preferenceError || push.savingPreference}
          trackColor={{ true: COLORS.primary, false: COLORS.divider }}
          accessibilityLabel="Message notifications"
        />
      </View>
    );
    footnote = push.preferenceError
      ? "Couldn't load your notification setting."
      : 'Notification previews keep messages and listings private.';
  } else if (push.permission.status === 'undetermined' || push.permission.canAskAgain) {
    body = (
      <RowItem icon="notifications-outline" label="Turn on notifications" onPress={startEnable} />
    );
    footnote = 'Get a notification when someone messages you.';
  } else {
    body = (
      <RowItem
        icon="notifications-off-outline"
        label="Notifications are off"
        value="Open Settings"
        onPress={openSettings}
      />
    );
    footnote = 'Notifications for Axis are turned off in your device settings.';
  }

  return (
    <>
      <Text accessibilityRole="header" style={styles.section}>Notifications</Text>
      {body}
      {typeof push.savedListingsEnabled === 'boolean' && (
        <View style={styles.row}>
          <View style={styles.notificationLabel}>
            <Ionicons name="heart-outline" size={16} color={COLORS.primary} />
            <Text style={styles.rowLabel}>Saved listing updates</Text>
          </View>
          <Switch
            value={push.savedListingsEnabled}
            onValueChange={toggleSavedListings}
            disabled={push.savingSavedListingPreference}
            trackColor={{ true: COLORS.primary, false: COLORS.divider }}
            accessibilityLabel="Saved listing updates"
          />
        </View>
      )}
      {push.savedListingPreferenceError && (
        <RowItem icon="refresh-outline" label="Retry loading saved listing settings"
          onPress={() => void push.retrySavedListingPreference()} />
      )}
      {footnote ? (
        <Text
          style={styles.footnote}
          onPress={push.preferenceError ? () => push.retryPreference() : undefined}
        >
          {footnote}
          {push.preferenceError ? ' Tap to retry.' : ''}
        </Text>
      ) : null}
    </>
  );
}

export default function SettingsScreen({ navigation }: Props) {
  const { signOut } = useAuth();
  const deleteAccount = useDeleteAccount();
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  // mailto: can fail on a device with no configured mail client — fall back to
  // showing the address so the user can reach us from anywhere.
  const openSupportEmail = (subject: string) => {
    const url = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;
    Linking.openURL(url).catch(() => {
      Alert.alert('Email us', `Reach our team at ${SUPPORT_EMAIL}`);
    });
  };

  const canDelete = confirmText === 'DELETE' && !deleteAccount.isPending;

  const closeDeleteModal = () => {
    setDeleteModalVisible(false);
    setConfirmText('');
  };

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch (e) {
      Alert.alert(
        'Sign out failed',
        errorMessage(e, 'Please try again.'),
      );
    }
  };

  const handleDeleteAccount = async () => {
    if (!canDelete) return;
    try {
      // Deletes the auth user + cascades through their owned data server-side
      // (migration 0010), then signs the now-gone session out locally.
      // RootNavigator reacts to the session change; no manual navigation.
      await deleteAccount.mutateAsync();
      closeDeleteModal();
    } catch (e) {
      Alert.alert(
        'Delete account failed',
        errorMessage(e, 'Please try again.'),
      );
    }
  };

  return (
    <Screen background="surface">
      <ScreenHeader title="Settings" onBack={() => navigation.goBack()} bordered />

      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <Text accessibilityRole="header" style={styles.section}>Account</Text>
        <RowItem icon="create-outline" label="Edit profile" onPress={() => navigation.navigate('EditProfile')} />
        <RowItem icon="key-outline" label="Change password" onPress={() => navigation.navigate('ForgotPassword')} />

        <NotificationsSection />
        <RowItem icon="search-outline" label="Saved search alerts" onPress={() => navigation.navigate('SavedSearchAlerts')} />

        <Text accessibilityRole="header" style={styles.section}>Privacy &amp; safety</Text>
        <RowItem icon="ban-outline" label="Blocked users" onPress={() => navigation.navigate('BlockedUsers')} />

        <Text accessibilityRole="header" style={styles.section}>Support</Text>
        <RowItem icon="help-circle-outline" label="Help & support" onPress={() => openSupportEmail('Axis help request')} />
        <RowItem icon="flag-outline" label="Report a problem" onPress={() => openSupportEmail('Axis problem report')} />

        <Text accessibilityRole="header" style={styles.section}>Legal</Text>
        <RowItem icon="document-text-outline" label="Privacy policy" onPress={() => navigation.navigate('PrivacyPolicy')} />
        <RowItem icon="reader-outline" label="Terms of service" onPress={() => navigation.navigate('TermsOfService')} />
        <RowItem icon="people-outline" label="Community guidelines" onPress={() => navigation.navigate('CommunityGuidelines')} />

        <PressableScale
          style={styles.logout}
          onPress={() => {
            haptics.impact();
            handleSignOut();
          }}
          scaleTo={0.98}
          accessibilityRole="button"
          accessibilityLabel="Log out"
        >
          {({ pressed }) => (
            <>
              <Ionicons name={pressed ? 'log-out' : 'log-out-outline'} size={20} color={COLORS.text} />
              <Text style={styles.logoutText}>Log out</Text>
            </>
          )}
        </PressableScale>

        <Text accessibilityRole="header" style={styles.section}>Account deletion</Text>
        <RowItem danger icon="trash-outline" label="Delete account" onPress={() => setDeleteModalVisible(true)} />
      </ScrollView>

      {/* ── Delete account confirmation modal ── */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !deleteAccount.isPending && closeDeleteModal()}
      >
        {/* Keyboard-aware, because the dialog asks you to type. As a plain View
            the "Type DELETE" field and both buttons sat centred on screen, and
            on a smaller iPhone the keyboard covered them. Inside a Modal the
            content starts at the top of the window, so the avoidance needs no
            offset; the card re-centres in the space above the keyboard. */}
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <BlurView intensity={20} tint="dark" style={StyleSheet.absoluteFill} />
          <ScrollView style={styles.modalCard} contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.modalTitle}>Delete account</Text>
            <Text style={styles.modalBody}>
              Your listings, messages, and profile will be permanently removed.
              This cannot be undone.
            </Text>

            {/* The 14-day re-signup cooldown is enforced in the database (0031) so
                deletion can't be used to escape a block or a report history. Users
                hit it at signup, long after this screen — so warn here, not there. */}
            <Text style={styles.modalWarning}>
              This email address cannot be used to create a new Axis account for 14
              days. If you only want a break, sign out instead.
            </Text>

            <Text style={styles.modalInputLabel}>Type DELETE to confirm</Text>
            <TextInput
              style={styles.modalInput}
              value={confirmText}
              onChangeText={setConfirmText}
              placeholder="DELETE"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
            />

            <PressableScale
              style={[styles.deleteButton, !canDelete && styles.deleteButtonDisabled]}
              disabled={!canDelete}
              onPress={() => {
                haptics.impact();
                handleDeleteAccount();
              }}
              scaleTo={0.97}
              accessibilityRole="button"
              accessibilityState={{ disabled: !canDelete, busy: deleteAccount.isPending }}
            >
              <Text style={styles.deleteButtonText}>
                {deleteAccount.isPending ? 'Deleting…' : 'Permanently delete account'}
              </Text>
            </PressableScale>

            <PressableScale
              style={styles.cancelButton}
              disabled={deleteAccount.isPending}
              onPress={() => {
                haptics.tap();
                closeDeleteModal();
              }}
              scaleTo={0.97}
              accessibilityRole="button"
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </PressableScale>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, paddingBottom: 40 },
  section: { ...fieldStyles.label, fontSize: 15, color: COLORS.textSecondary, fontFamily: FONTS.semibold, marginTop: 24, marginBottom: 5 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.separator,
  },
  notificationLabel: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowValue: { fontSize: SIZES.sm, color: COLORS.textSecondary },
  footnote: { fontSize: SIZES.sm, color: COLORS.textSecondary, lineHeight: 18, marginTop: 8 },
  rowLabel: { flex: 1, fontSize: SIZES.base, color: COLORS.text },
  danger: { color: COLORS.error, fontFamily: FONTS.semibold },
  logout: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: COLORS.surfaceAlt, borderRadius: SIZES.borderRadius,
    marginTop: 24, paddingVertical: 12, minHeight: SIZES.buttonHeight,
  },
  logoutText: { fontFamily: FONTS.semibold, fontSize: SIZES.base, color: COLORS.text },

  /* delete modal */
  modalOverlay: {
    flex: 1,
    backgroundColor: COLORS.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  modalCard: {
    width: '100%',
    // Alert-sized on iPad: the overlay centres the card, and without a cap a
    // one-decision dialog would stretch to ~1300pt (src/lib/layout.ts).
    maxWidth: DIALOG_MAX_WIDTH,
    backgroundColor: COLORS.white,
    borderRadius: SIZES.borderRadiusLg,
    flexGrow: 0,
  },
  modalContent: { padding: 20 },
  modalTitle: {
    fontSize: SIZES.lg,
    fontFamily: FONTS.bold,
    color: COLORS.text,
    marginBottom: 10,
  },
  modalBody: {
    fontSize: SIZES.base,
    color: COLORS.textSecondary,
    lineHeight: 21,
    marginBottom: 18,
  },
  modalWarning: {
    fontSize: SIZES.md,
    color: COLORS.error,
    lineHeight: 18,
    marginBottom: 18,
  },
  modalInputLabel: { ...fieldStyles.label, marginBottom: 8 },
  modalInput: { ...fieldStyles.input, marginBottom: 18 },
  deleteButton: {
    minHeight: SIZES.buttonHeight,
    paddingVertical: 10,
    backgroundColor: COLORS.error,
    borderRadius: SIZES.borderRadius,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonDisabled: {
    opacity: 0.5,
  },
  deleteButtonText: {
    fontSize: SIZES.base,
    fontFamily: FONTS.semibold,
    textAlign: 'center',
    color: COLORS.white,
  },
  cancelButton: {
    minHeight: SIZES.buttonHeight,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  cancelButtonText: {
    fontSize: SIZES.base,
    fontFamily: FONTS.semibold,
    color: COLORS.textSecondary,
  },
});
