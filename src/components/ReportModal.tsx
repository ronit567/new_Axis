import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import BottomSheet from './layout/BottomSheet';
import HeaderIconButton from './layout/HeaderIconButton';
import PressableScale from './PressableScale';
import PrimaryButton from './PrimaryButton';
import { fieldStyles } from './listing/fieldStyles';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import { haptics } from '../lib/haptics';
import { reportErrorMessage } from '../lib/reportErrors';
import { ReportReason, ReportTarget } from '../types';

const REASONS: { key: ReportReason; label: string }[] = [
  { key: 'scam', label: 'Scam or fraud' },
  { key: 'threat', label: 'Threat' },
  { key: 'harassment', label: 'Harassment' },
  { key: 'explicit', label: 'Sexual or explicit content' },
  { key: 'underage', label: 'Someone may be under 16' },
  { key: 'prohibited_item', label: 'Prohibited item' },
  { key: 'spam', label: 'Spam' },
  { key: 'other', label: 'Other' },
];

// reports_note_length (0059).
const NOTE_MAX = 500;

type Props = {
  visible: boolean;
  target: ReportTarget;
  targetName?: string;
  onClose: () => void;
  onSubmit: (reason: ReportReason, note?: string) => Promise<void>;
  onBlock?: () => Promise<void>;
  // Who gets blocked, when that isn't the thing being reported. A 'listing'
  // report names the listing in `targetName` but blocks its seller, so the
  // button would otherwise offer to "Block Vintage Desk Lamp". Defaults to
  // targetName, which is already the person for 'user' and 'chat'.
  blockName?: string;
  // Called after a block succeeds and the user dismisses the confirmation.
  // Screens use it to leave: the blocked person's listings, profile and
  // conversation are hidden by RLS from that moment, so staying put would show
  // content that is no longer theirs to see.
  onBlocked?: () => void;
};

export default function ReportModal({
  visible,
  target,
  targetName,
  onClose,
  onSubmit,
  onBlock,
  blockName,
  onBlocked,
}: Props) {
  const [selected, setSelected] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [blocking, setBlocking] = useState(false);

  // RN's Modal keeps this component mounted while visible={false}, so an
  // onSubmit/onBlock promise that resolves after the sheet is dismissed would
  // otherwise write stale state (flip `submitted` to true and show the "Report
  // submitted" confirmation the next time it opens). A plain "is open" boolean
  // isn't enough: it re-arms to true on reopen, so a promise from a *previous*
  // open would still write into the freshly reopened sheet. Instead we tag each
  // open/close with a monotonic session id; a handler captures the session it
  // started in and only applies its result if the sheet is still in that
  // session. Bumped both here (parent-driven visibility changes) and
  // synchronously in handleClose (so a promise resolving in the gap before the
  // effect runs is still invalidated).
  const sessionRef = useRef(0);
  useEffect(() => {
    sessionRef.current += 1;
  }, [visible]);

  const handleSubmit = async () => {
    if (!selected || submitting) return;
    haptics.impact();
    const session = sessionRef.current;
    setSubmitting(true);
    try {
      await onSubmit(selected, note.trim() || undefined);
      if (sessionRef.current === session) setSubmitted(true);
    } catch (error) {
      if (sessionRef.current === session) {
        Alert.alert('Report not sent', reportErrorMessage(error));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    sessionRef.current += 1;
    setSelected(null);
    setNote('');
    setSubmitted(false);
    // Also clear the in-flight flags: RN's Modal keeps this component mounted
    // while visible={false}, so without this, closing mid-request and
    // reopening before the request settles would show a stuck "Submitting…"/
    // "Blocking…" button until the background call finishes.
    setSubmitting(false);
    setBlocking(false);
    onClose();
  };

  const blockTarget = blockName ?? targetName ?? 'This user';

  const handleBlock = async () => {
    if (blocking) return;
    const session = sessionRef.current;
    setBlocking(true);
    try {
      await onBlock?.();
      if (sessionRef.current === session) {
        Alert.alert(
          'User blocked',
          `${blockTarget} has been blocked. You will no longer see their content.`,
          // Close (rather than fall back to the reason-picker view) once the
          // user has acknowledged the block, then let the screen move on.
          [
            {
              text: 'OK',
              onPress: () => {
                handleClose();
                onBlocked?.();
              },
            },
          ],
        );
      }
    } catch {
      if (sessionRef.current === session) {
        Alert.alert('Something went wrong', "We couldn't block this user. Please try again.");
      }
    } finally {
      setBlocking(false);
    }
  };

  // Blocking is reversible but not trivial — it hides both people from each
  // other everywhere — so it is confirmed from either place it is offered.
  const confirmBlock = () => {
    if (blocking) return;
    haptics.tap();
    Alert.alert(
      `Block ${blockTarget}?`,
      "They won't be able to message you, and neither of you will see the other's " +
        'profile or listings. You can unblock them any time in Settings > Blocked users.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Block', style: 'destructive', onPress: handleBlock },
      ],
    );
  };

  const blockButton = onBlock ? (
    <PressableScale
      style={[styles.blockBtn, blocking && styles.disabled]}
      onPress={confirmBlock}
      disabled={blocking}
      accessibilityRole="button"
      accessibilityLabel={`Block ${blockTarget}`}
      accessibilityState={{ disabled: blocking, busy: blocking }}
    >
      {({ pressed }) => (
        <>
          <Ionicons name={pressed ? 'hand-left' : 'hand-left-outline'} size={18} color={COLORS.error} />
          <Text style={styles.blockText}>{blocking ? 'Blocking…' : `Block ${blockTarget}`}</Text>
        </>
      )}
    </PressableScale>
  ) : null;

  const targetLabel =
    target === 'listing' ? 'listing' : target === 'chat' ? 'conversation' : 'user';

  return (
    <BottomSheet
      visible={visible}
      title={submitted ? 'Report submitted' : `Report ${targetLabel}`}
      onClose={handleClose}
      action={!submitted && (
        <HeaderIconButton plain icon="close" size={22} color={COLORS.text}
          onPress={handleClose} accessibilityLabel="Close" />
      )}
    >
      {submitted ? (
        <View style={styles.confirmation}>
          <Text style={styles.body}>
            Thanks for letting us know. Our team will review this {targetLabel}. We usually send
            a confirmation email too. If it doesn't arrive, we still have your report.
          </Text>
          {selected === 'threat' && (
            <Text style={styles.danger}>If you are in danger, call 911.</Text>
          )}
          {blockButton}
          <PrimaryButton title="Done" onPress={handleClose} />
        </View>
      ) : (
        <>
          <Text style={styles.body}>Why are you reporting this {targetLabel}?</Text>
          <View style={styles.reasonList}>
            {REASONS.map(reason => {
              const active = selected === reason.key;
              return (
                <PressableScale
                  key={reason.key}
                  style={styles.reason}
                  onPress={() => {
                    haptics.tap();
                    setSelected(reason.key);
                  }}
                  accessibilityRole="radio"
                  accessibilityLabel={reason.label}
                  accessibilityState={{ checked: active }}
                >
                  <Text style={[styles.label, active && styles.selected]}>{reason.label}</Text>
                  {active && <Ionicons name="checkmark" size={20} color={COLORS.primary} />}
                </PressableScale>
              );
            })}
          </View>
          <TextInput
            style={[fieldStyles.input, styles.note]}
            value={note}
            onChangeText={setNote}
            placeholder="Anything else we should know? (optional)"
            placeholderTextColor={COLORS.textSecondary}
            accessibilityLabel="Add a note, optional"
            maxFontSizeMultiplier={1.6}
            multiline
            editable={!submitting}
            maxLength={NOTE_MAX}
          />
          <PressableScale
            style={[styles.submit, (!selected || submitting) && styles.disabled]}
            onPress={handleSubmit}
            disabled={!selected || submitting}
            accessibilityRole="button"
            accessibilityState={{ disabled: !selected || submitting, busy: submitting }}
          >
            <Text style={styles.submitText}>{submitting ? 'Submitting…' : 'Submit report'}</Text>
          </PressableScale>

          {blockButton && (
            <>
              <Text style={styles.orText}>or</Text>
              {blockButton}
            </>
          )}
        </>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { fontSize: SIZES.base, lineHeight: 21, color: COLORS.textSecondary },
  reasonList: { marginTop: 8, marginBottom: 16 },
  reason: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.separator,
  },
  label: { flex: 1, fontSize: SIZES.base, color: COLORS.text },
  selected: { color: COLORS.primary, fontFamily: FONTS.semibold },
  submit: {
    backgroundColor: COLORS.primary, borderRadius: SIZES.borderRadius, minHeight: SIZES.buttonHeight,
    alignItems: 'center', justifyContent: 'center', paddingVertical: 10,
  },
  submitText: { fontFamily: FONTS.semibold, fontSize: SIZES.base, color: COLORS.white },
  disabled: { opacity: 0.5 },
  orText: { fontSize: SIZES.md, textAlign: 'center', color: COLORS.textMuted, marginTop: 12 },
  blockBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, minHeight: 48,
  },
  blockText: { flexShrink: 1, fontSize: SIZES.base, color: COLORS.error, fontFamily: FONTS.semibold },
  confirmation: { gap: 16 },
  danger: { fontSize: SIZES.base, lineHeight: 21, color: COLORS.text, fontFamily: FONTS.semibold },
  note: { minHeight: 76, maxHeight: 120, marginBottom: 16, textAlignVertical: 'top' },
});
