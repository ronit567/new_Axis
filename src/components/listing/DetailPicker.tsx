import { useState } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SIZES } from '../../constants/theme';
import { LIMITS } from '../../constants/limits';
import { LISTING_CATEGORIES } from '../../constants/categories';
import { haptics } from '../../lib/haptics';
import BottomSheet from '../layout/BottomSheet';
import SheetOptions from '../layout/SheetOptions';
import PressableScale from '../PressableScale';
import { fieldStyles } from './fieldStyles';
import LockedHint from './LockedHint';

const OPTIONS = {
  Category: LISTING_CATEGORIES,
  Condition: ['Like new', 'Good', 'Fair'],
  Pickup: ['Library', 'Student centre', 'Dorm lobby', 'Campus café', 'Gym entrance'],
};

type Props = {
  label: keyof typeof OPTIONS;
  value: string;
  onChange: (choice: string) => void;
  locked?: boolean;
  onLockedPress?: () => void;
  editable?: boolean;
};

export default function DetailPicker({ label, value, onChange, locked, onLockedPress, editable = true }: Props) {
  const [open, setOpen] = useState(false);
  const display = value.trim() || 'Choose';
  const close = () => {
    Keyboard.dismiss();
    setOpen(false);
  };

  return (
    <View>
      <PressableScale
        style={styles.row}
        scaleTo={0.98}
        disabled={!editable}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${display}`}
        accessibilityHint={locked ? 'Requires review to change' : undefined}
        onPress={() => {
          Keyboard.dismiss();
          if (locked) return onLockedPress?.();
          haptics.tap();
          setOpen(true);
        }}
      >
        <Text style={styles.label} maxFontSizeMultiplier={1.6}>{label}</Text>
        <Text style={[styles.value, !!value.trim() && !locked && { color: COLORS.text }]} maxFontSizeMultiplier={1.6} numberOfLines={1}>{display}</Text>
        <Ionicons name={locked ? 'lock-closed-outline' : 'chevron-forward'} size={16} color={COLORS.textSecondary} />
      </PressableScale>
      {locked && <LockedHint label={`${label} requires review to change`} />}
      <BottomSheet
        title={label}
        visible={open && !locked && editable}
        onClose={close}
        action={label === 'Pickup' ? (
          <PressableScale onPress={close} accessibilityRole="button" hitSlop={10}>
            <Text style={styles.done}>Done</Text>
          </PressableScale>
        ) : undefined}
      >
        {label === 'Pickup' && (
          <TextInput
            editable={editable}
            style={fieldStyles.input}
            value={value}
            onChangeText={onChange}
            maxLength={LIMITS.pickup}
            maxFontSizeMultiplier={1.6}
            accessibilityLabel="Pickup spot"
            placeholder="Enter a pickup spot"
            placeholderTextColor={COLORS.textSecondary}
            returnKeyType="done"
            onSubmitEditing={close}
          />
        )}
        <SheetOptions options={OPTIONS[label]} value={value} onSelect={choice => {
          onChange(choice);
          close();
        }} />
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 50, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.separator,
  },
  label: { color: COLORS.text, fontSize: SIZES.base },
  value: { flex: 1, textAlign: 'right', fontSize: SIZES.base, color: COLORS.textSecondary },
  done: { fontSize: SIZES.base, fontWeight: '600', color: COLORS.primary },
});
