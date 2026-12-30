import { LIMITS } from '../../constants/limits';
import { View, TextInput, Pressable, StyleSheet } from 'react-native';
import { fieldStyles } from './fieldStyles';
import { COLORS } from '../../constants/theme';
import LockedHint from './LockedHint';

type Props = {
  editable?: boolean;
  onNext?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  value: string;
  onChange: (title: string) => void;
  // A disabled input swallows taps, so the overlay opens the review prompt.
  locked?: boolean;
  onLockedPress?: () => void;
};

export default function TitleField({
  value, editable = true, onChange, locked, onLockedPress, onNext, onFocus, onBlur,
}: Props) {
  return (
    <View>
      <View>
        <TextInput
          maxLength={LIMITS.title}
          style={fieldStyles.input}
          accessibilityLabel="Title"
          maxFontSizeMultiplier={1.6}
          onFocus={onFocus}
          onBlur={onBlur}
          onSubmitEditing={onNext}
          submitBehavior="submit"
          value={value}
          onChangeText={onChange}
          placeholder="What are you selling?"
          placeholderTextColor={COLORS.textSecondary}
          returnKeyType="next"
          editable={editable && !locked}
        />
        {locked && <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onLockedPress}
          accessibilityRole="button"
          accessibilityLabel="Title requires review to change"
        />}
      </View>
      {locked && <LockedHint label="Title requires review to change" />}
    </View>
  );
}
