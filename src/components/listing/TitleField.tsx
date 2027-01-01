import { LIMITS } from '../../constants/limits';
import { TextInput } from 'react-native';
import { fieldStyles } from './fieldStyles';
import { COLORS } from '../../constants/theme';

type Props = {
  editable?: boolean;
  onNext?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  value: string;
  onChange: (title: string) => void;
};

export default function TitleField({
  value, editable = true, onChange, onNext, onFocus, onBlur,
}: Props) {
  return (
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
      editable={editable}
    />
  );
}
