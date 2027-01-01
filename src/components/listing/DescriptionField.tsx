import { Text, TextInput, View, StyleSheet } from 'react-native';
import { LIMITS } from '../../constants/limits';
import { COLORS, SIZES } from '../../constants/theme';
import { fieldStyles } from './fieldStyles';

type Props = {
  editable?: boolean;
  value: string;
  onChange: (description: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
};

export default function DescriptionField({ value, editable = true, onChange, onFocus, onBlur }: Props) {
  return (
    <View>
      <TextInput
        accessibilityLabel="Description"
        maxLength={LIMITS.description}
        maxFontSizeMultiplier={1.6}
        style={[fieldStyles.input, styles.description]}
        editable={editable}
        value={value}
        onChangeText={t => onChange(t.slice(0, LIMITS.description))}
        onFocus={onFocus}
        onBlur={onBlur}
        placeholder="Anything a buyer should know"
        placeholderTextColor={COLORS.textSecondary}
        multiline
        textAlignVertical="top"
      />
      {value.length > 0 && (
        <Text style={styles.count}>{value.length}/{LIMITS.description}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  description: { maxHeight: 140, paddingTop: 14, paddingBottom: 14 },
  count: { textAlign: 'right', marginTop: 4, fontSize: SIZES.sm, color: COLORS.textSecondary },
});
