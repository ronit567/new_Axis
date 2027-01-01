import { Text, StyleSheet, ActivityIndicator, View, ViewStyle, TextStyle } from 'react-native';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import PressableScale from './PressableScale';
import { haptics } from '../lib/haptics';

type Props = {
  title: string;
  onPress: () => void;
  loading?: boolean;
  style?: ViewStyle;
  textStyle?: TextStyle;
  disabled?: boolean;
  inverted?: boolean;
};

export default function PrimaryButton({ title, onPress, loading = false, style, textStyle, disabled = false, inverted = false }: Props) {
  const isInactive = disabled || loading;

  const handlePress = () => {
    if (isInactive) return;
    haptics.impact();
    onPress();
  };

  return (
    <PressableScale
      style={[styles.wrapper, style]}
      onPress={handlePress}
      disabled={isInactive}
      accessibilityRole="button"
      // While loading the title is swapped for a spinner, so without this
      // VoiceOver would announce a button with no name.
      accessibilityLabel={title}
      accessibilityState={{ disabled: isInactive, busy: loading }}
    >
      <View style={[styles.button, inverted && styles.invertedButton, disabled && !loading && styles.disabled]}>
        {loading ? (
          <ActivityIndicator color={inverted ? COLORS.primary : COLORS.white} />
        ) : (
          <Text style={[styles.text, inverted && styles.invertedText, disabled && styles.disabledText, textStyle]} maxFontSizeMultiplier={1.6}>{title}</Text>
        )}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  button: {
    backgroundColor: COLORS.primary,
    borderRadius: 18,
    borderCurve: 'continuous',
    minHeight: SIZES.buttonHeight,
    paddingVertical: 11, paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  invertedButton: { backgroundColor: COLORS.white },
  invertedText: { color: COLORS.primary },
  disabled: {
    backgroundColor: COLORS.surfaceAlt,
  },
  disabledText: { color: COLORS.textMuted },
  text: {
    color: COLORS.white,
    fontFamily: FONTS.semibold, fontSize: SIZES.base,
    textAlign: 'center', letterSpacing: 0.1,
  },
});
