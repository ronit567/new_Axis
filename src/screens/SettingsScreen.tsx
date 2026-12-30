import { errorMessage } from '../lib/errors';
import { useState, ComponentProps } from 'react';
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
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { COLORS, SIZES, SHADOWS, FONTS } from '../constants/theme';
import { RootStackParamList } from '../types';
import PressableScale from '../components/PressableScale';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import Card, { SectionLabel } from '../components/layout/Card';
import { useAuth } from '../context/AuthContext';
import { useDeleteAccount } from '../hooks/useProfile';
import { haptics } from '../lib/haptics';
import { DIALOG_MAX_WIDTH } from '../lib/layout';
import { SUPPORT_EMAIL } from '../constants/contact';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

type IoniconsName = ComponentProps<typeof Ionicons>['name'];

function RowItem({
  icon,
  label,
  value,
  onPress,
}: {
  icon: IoniconsName;
  label: string;
  value?: string;
  onPress?: () => void;
}) {
  const content = (
    <>
      <View style={styles.rowLeft}>
        <View style={styles.rowIconBox}>
          <Ionicons name={icon} size={16} color={COLORS.primary} />
        </View>
        <Text style={styles.rowLabel}>{label}</Text>
      </View>
      <View style={styles.rowRight}>
        {value != null && <Text style={styles.rowValue}>{value}</Text>}
        {onPress && <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />}
      </View>
    </>
  );

  if (!onPress) {
    return <View style={styles.row}>{content}</View>;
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
    >
      {content}
    </PressableScale>
  );
}

function RowDivider() {
  return <View style={styles.rowDivider} />;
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
    <Screen>
      <ScreenHeader title="Settings" onBack={() => navigation.goBack()} bordered />

      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        {/* ── ACCOUNT ── */}
        <SectionLabel title="ACCOUNT" />
        <Card style={styles.card}>
          <RowItem icon="create-outline" label="Edit profile" onPress={() => navigation.navigate('EditProfile')} />
          <RowDivider />
          {/* Reuses the reset-by-email-code flow — both screens are registered
              in the signed-in group too (App.tsx), and the OTP path works the
              same whether or not a session exists. */}
          <RowItem
            icon="key-outline"
            label="Change password"
            onPress={() => navigation.navigate('ForgotPassword')}
          />
        </Card>

        {/* ── PRIVACY & SAFETY ── */}
        <SectionLabel title="PRIVACY & SAFETY" />
        <Card style={styles.card}>
          <RowItem
            icon="ban-outline"
            label="Blocked users"
            onPress={() => navigation.navigate('BlockedUsers')}
          />
        </Card>

        {/* ── SUPPORT ── */}
        <SectionLabel title="SUPPORT" />
        <Card style={styles.card}>
          <RowItem
            icon="help-circle-outline"
            label="Help & support"
            onPress={() => openSupportEmail('Axis help request')}
          />
          <RowDivider />
          <RowItem
            icon="flag-outline"
            label="Report a problem"
            onPress={() => openSupportEmail('Axis problem report')}
          />
        </Card>

        {/* ── LEGAL ── */}
        <SectionLabel title="LEGAL" />
        <Card style={styles.card}>
          <RowItem
            icon="document-text-outline"
            label="Privacy policy"
            onPress={() => navigation.navigate('PrivacyPolicy')}
          />
          <RowDivider />
          <RowItem
            icon="reader-outline"
            label="Terms of service"
            onPress={() => navigation.navigate('TermsOfService')}
          />
          <RowDivider />
          <RowItem
            icon="people-outline"
            label="Community guidelines"
            onPress={() => navigation.navigate('CommunityGuidelines')}
          />
        </Card>

        {/* ── Log out ── */}
        <PressableScale
          style={styles.logoutCard}
          onPress={() => {
            haptics.impact();
            handleSignOut();
          }}
          scaleTo={0.98}
          accessibilityRole="button"
        >
          <View style={styles.logoutIconBox}>
            <Ionicons name="log-out-outline" size={16} color={COLORS.error} />
          </View>
          <Text style={styles.logoutText}>Log out</Text>
        </PressableScale>

        {/* ── DANGER ZONE ── */}
        <SectionLabel title="DANGER ZONE" />
        <Card style={styles.card}>
          <PressableScale
            style={styles.row}
            onPress={() => {
              haptics.tap();
              setDeleteModalVisible(true);
            }}
            scaleTo={0.98}
            accessibilityRole="button"
          >
            <View style={styles.rowLeft}>
              <View style={styles.dangerIconBox}>
                <Ionicons name="trash-outline" size={16} color={COLORS.error} />
              </View>
              <Text style={styles.dangerRowLabel}>Delete account</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={COLORS.error} />
          </PressableScale>
        </Card>
      </ScrollView>

      {/* ── Delete account confirmation modal ── */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeDeleteModal}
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
          <View style={styles.modalCard}>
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
              onPress={() => {
                haptics.tap();
                closeDeleteModal();
              }}
              scaleTo={0.97}
              accessibilityRole="button"
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </PressableScale>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  /* scroll */
  container: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 40,
  },

  /* card — the surface itself (background, radius, shadow) comes from
     <Card>; only the inner padding and group spacing are local. */
  card: {
    paddingHorizontal: 16,
  },

  /* rows */
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  rowIconBox: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: COLORS.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: {
    fontSize: SIZES.base,
    color: COLORS.text,
    flex: 1,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowValue: {
    fontSize: SIZES.sm,
    color: COLORS.textSecondary,
  },
  rowDivider: {
    height: 1,
    backgroundColor: COLORS.divider,
  },

  /* logout */
  logoutCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.white,
    borderRadius: SIZES.borderRadius,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    // Group spacing now comes from SectionLabel's top margin, but Log out has
    // no label above it — so it carries its own matching gap.
    marginTop: 22,
    marginBottom: 4,
    ...SHADOWS.card,
  },
  logoutIconBox: {
    // Matches rowIconBox and dangerIconBox, the other two tiles in this
    // same list; this one sat 2px smaller.
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,59,48,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    fontSize: SIZES.base,
    fontWeight: '600',
    color: COLORS.error,
  },

  /* danger zone */
  dangerIconBox: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,59,48,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerRowLabel: {
    fontSize: SIZES.base,
    fontWeight: '600',
    color: COLORS.error,
    flex: 1,
  },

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
    padding: 20,
  },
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
  modalInputLabel: {
    fontSize: SIZES.sm,
    fontWeight: '600',
    color: COLORS.text,
    marginBottom: 8,
  },
  modalInput: {
    height: SIZES.inputHeight,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    borderRadius: SIZES.borderRadiusSm,
    paddingHorizontal: 14,
    fontSize: SIZES.base,
    color: COLORS.text,
    backgroundColor: COLORS.inputBackground,
    marginBottom: 18,
  },
  deleteButton: {
    height: SIZES.buttonHeight,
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
    fontWeight: '700',
    color: COLORS.white,
  },
  cancelButton: {
    height: SIZES.buttonHeight,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  cancelButtonText: {
    fontSize: SIZES.base,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
});
