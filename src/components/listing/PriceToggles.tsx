import type { Ref } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { COLORS, SIZES, FONTS } from '../../constants/theme';
import { parsePrice, formatAmount } from '../../lib/formatPrice';
import PressableScale from '../PressableScale';

type Props = {
  inputRef?: Ref<TextInput>;
  editable?: boolean;
  price: string;
  onPriceChange: (price: string) => void;
  isFree: boolean;
  onToggleFree: () => void;
  isTrade: boolean;
  onToggleTrade: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
};

export default function PriceToggles({
  inputRef, price, editable = true, onPriceChange, isFree, onToggleFree,
  isTrade, onToggleTrade, onFocus, onBlur,
}: Props) {
  const amount = parsePrice(price);
  return (
    <View>
      <View style={styles.row}>
        <View style={[styles.control, styles.amount]}>
          <Text style={styles.dollar} maxFontSizeMultiplier={1.4}>$</Text>
          <TextInput
            ref={inputRef}
            style={styles.input}
            accessibilityLabel="Price"
            maxFontSizeMultiplier={1.4}
            editable={editable}
            value={price}
            onChangeText={onPriceChange}
            onFocus={onFocus}
            onBlur={onBlur}
            placeholder="0"
            placeholderTextColor={COLORS.textSecondary}
            keyboardType="decimal-pad"
            returnKeyType="done"
          />
        </View>
        {([
          ['Free', isFree, onToggleFree],
          ['Trade', isTrade, onToggleTrade],
        ] as const).map(([label, selected, toggle]) => (
          <PressableScale
            key={label}
            style={[styles.control, styles.toggle, selected && styles.active]}
            onPress={toggle}
            disabled={!editable}
            accessibilityRole="button"
            accessibilityState={{ selected }}
          >
            <Text maxFontSizeMultiplier={1.4} style={[styles.toggleText, selected && styles.activeText]}>
              {label}
            </Text>
          </PressableScale>
        ))}
      </View>
      {price.length > 0 && amount === null && (
        <Text style={{ color: COLORS.error }}>Enter $0 to $100,000 with up to two decimal places.</Text>
      )}
      {amount !== null && /[,$]/.test(price) && (
        <Text style={{ color: COLORS.textSecondary }}>{formatAmount(amount)}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  control: {
    minHeight: 48, backgroundColor: COLORS.surfaceAlt, borderRadius: SIZES.borderRadius,
    alignItems: 'center', justifyContent: 'center',
  },
  amount: { flex: 1, flexDirection: 'row', paddingHorizontal: 15, gap: 4 },
  dollar: { fontSize: SIZES.base, color: COLORS.textSecondary },
  input: { flex: 1, alignSelf: 'stretch', fontSize: SIZES.base, color: COLORS.text, fontVariant: ['tabular-nums'] },
  toggle: { width: 70 },
  active: { backgroundColor: COLORS.primary },
  toggleText: { fontFamily: FONTS.semibold, fontSize: SIZES.base, color: COLORS.text },
  activeText: { color: COLORS.white },
});
