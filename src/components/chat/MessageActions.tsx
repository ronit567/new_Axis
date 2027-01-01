import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, SIZES } from '../../constants/theme';
import BottomSheet from '../layout/BottomSheet';
import PressableScale from '../PressableScale';

export const REACTIONS = [
  { emoji: '👍', name: 'Like' },
  { emoji: '❤️', name: 'Love' },
  { emoji: '😂', name: 'Laugh' },
  { emoji: '🙌', name: 'Celebrate' },
  { emoji: '😮', name: 'Surprised' },
  { emoji: '😢', name: 'Sad' },
] as const;

type Props = {
  visible: boolean;
  body?: string;
  ownReaction?: string;
  onClose: () => void;
  onClosed: () => void;
  onReply: () => void;
  onReact: (emoji: string | null) => void;
  reactionPending: boolean;
};

export default function MessageActions({
  visible, body, ownReaction, onClose, onClosed, onReply, onReact, reactionPending,
}: Props) {
  return (
    <BottomSheet visible={visible} title="Message actions" onClose={onClose} onClosed={onClosed}>
      <Text numberOfLines={3} style={styles.preview}>{body}</Text>
      <View style={styles.reactions}>
        {REACTIONS.map(({ emoji, name }) => {
          const selected = ownReaction === emoji;
          return (
            <PressableScale
              key={emoji}
              accessibilityRole="button"
              accessibilityLabel={selected ? `Remove ${name.toLowerCase()} reaction` : `${name} reaction`}
              accessibilityState={{ selected, disabled: reactionPending }}
              disabled={reactionPending}
              style={[styles.reaction, selected && styles.selected]}
              onPress={() => onReact(selected ? null : emoji)}
            >
              <Text style={styles.emoji} maxFontSizeMultiplier={1.35}>{emoji}</Text>
            </PressableScale>
          );
        })}
      </View>
      <PressableScale style={styles.reply} accessibilityRole="button" accessibilityLabel="Reply" onPress={onReply}>
        <Ionicons name="arrow-undo-outline" color={COLORS.primary} size={21} />
        <Text style={styles.replyLabel}>Reply</Text>
      </PressableScale>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  preview: {
    borderLeftWidth: 2, borderLeftColor: COLORS.primary, paddingLeft: 10,
    color: COLORS.textSecondary, fontSize: SIZES.base,
  },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 14 },
  reaction: {
    flexGrow: 1, minWidth: 44, height: 48, alignItems: 'center', justifyContent: 'center',
    backgroundColor: COLORS.surfaceAlt, borderRadius: 16, borderCurve: 'continuous',
  },
  selected: { backgroundColor: COLORS.primarySoft },
  emoji: { fontSize: 23 },
  reply: {
    minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12,
    backgroundColor: COLORS.primaryTint, borderRadius: 15, borderCurve: 'continuous',
  },
  replyLabel: { color: COLORS.primary, fontFamily: FONTS.semibold, fontSize: SIZES.base },
});
