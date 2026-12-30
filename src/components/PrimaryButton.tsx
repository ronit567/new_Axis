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
};

export default function PrimaryButton({ title, onPress, loading = false, style, textStyle, disabled = false }: Props) {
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
      <View style={[styles.button, isInactive ? styles.disabled : null]}>
        {loading ? (
          <ActivityIndicator color={COLORS.white} />
        ) : (
          <Text style={[styles.text, textStyle]} maxFontSizeMultiplier={1.6}>{title}</Text>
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
    borderRadius: SIZES.borderRadius,
    borderCurve: 'continuous',
    height: SIZES.buttonHeight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.55,
  },
  text: {
    color: COLORS.white,
    fontFamily: FONTS.semibold, fontSize: SIZES.base,
    letterSpacing: 0.2,
  },
});
