import { StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SIZES } from '../../constants/theme';
import { haptics } from '../../lib/haptics';
import PressableScale from '../PressableScale';

type Props = {
  options: readonly string[];
  value: string;
  onSelect: (value: string) => void;
};

export default function SheetOptions({ options, value, onSelect }: Props) {
  return options.map(option => {
    const selected = option === value;
    return (
      <PressableScale
        key={option}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={option}
        accessibilityState={{ selected }}
        onPress={() => {
          haptics.tap();
          onSelect(option);
        }}
      >
        <Text style={[styles.option, selected && styles.selected]}>{option}</Text>
        {selected && <Ionicons name="checkmark" size={20} color={COLORS.primary} />}
      </PressableScale>
    );
  });
}

const styles = StyleSheet.create({
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  option: { flex: 1, fontSize: SIZES.base, color: COLORS.text },
  selected: { fontWeight: '600', color: COLORS.primary },
});
