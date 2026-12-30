import React, { useEffect, useRef, useState } from 'react';
import { View, TextInput, Text, StyleSheet, ViewStyle, TextInputProps, Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SIZES } from '../constants/theme';
import { fieldStyles } from './listing/fieldStyles';
import { CURVE, DURATION } from '../constants/motion';
import PressableScale from './PressableScale';
import AnimatedIconToggle from './AnimatedIconToggle';

type Props = {
  label?: string;
  multiline?: boolean;
  maxLength?: number;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  keyboardType?: TextInputProps['keyboardType'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
  hint?: string;
  hintType?: 'info' | 'success' | 'error';
  rightElement?: React.ReactNode;
  style?: ViewStyle;
  inputRef?: React.RefObject<TextInput>;
};

export default function InputField({
  label,
  multiline = false,
  maxLength,
  value,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  keyboardType = 'default',
  autoCapitalize = 'none',
  hint,
  hintType = 'info',
  rightElement,
  style,
  inputRef,
}: Props) {
  const [focused, setFocused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const focusProgress = useRef(new Animated.Value(0)).current;

  // Border and background colors can't be driven natively, so focus is a real
  // layer that cross-fades over the resting field rather than a style swap.
  // Fading it keeps the field from flashing as focus moves between inputs —
  // with a hard swap, tabbing through a form strobes.
  useEffect(() => {
    Animated.timing(focusProgress, {
      toValue: focused ? 1 : 0,
      duration: DURATION.fast,
      easing: CURVE.standard,
      useNativeDriver: true,
    }).start();
  }, [focused, focusProgress]);

  const isPassword = secureTextEntry;

  return (
    <View style={[styles.container, style]}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.inputWrapper}>
        <Animated.View
          pointerEvents="none"
          style={[styles.focusRing, { opacity: focusProgress, backgroundColor: COLORS.primaryTint }]}
        />
        {hintType === 'error' && !!hint && <View pointerEvents="none" style={[styles.focusRing, styles.error]} />}
        <TextInput
          ref={inputRef}
          maxLength={maxLength}
          accessibilityLabel={label}
          multiline={multiline}
          style={[styles.input, multiline && styles.multiline]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={COLORS.textMuted}
          secureTextEntry={isPassword && !showPassword}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        {isPassword && (
          <PressableScale
            onPress={() => setShowPassword(!showPassword)}
            style={styles.rightBtn}
            hitSlop={8}
            scaleTo={0.85}
            accessibilityRole="button"
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
          >
            {({ pressed }) => (
              <AnimatedIconToggle
                active={showPassword}
                activeName="eye-off"
                inactiveName={pressed ? 'eye' : 'eye-outline'}
                activeColor={COLORS.textMuted}
                inactiveColor={COLORS.textMuted}
                size={18}
              />
            )}
          </PressableScale>
        )}
        {rightElement && !isPassword && <View style={styles.rightBtn}>{rightElement}</View>}
      </View>
      {hint ? (
        <View style={styles.hintRow}>
          {hintType === 'success' ? (
            <Ionicons name="checkmark-circle-outline" size={13} color={COLORS.success} />
          ) : null}
          <Text style={[styles.hint, hintType === 'success' ? styles.hintSuccess : null, hintType === 'error' ? styles.hintError : null]}>
            {hint}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  label: { ...fieldStyles.label, marginBottom: 6 },
  inputWrapper: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surfaceAlt,
    borderRadius: SIZES.borderRadius, paddingRight: 14,
  },
  focusRing: {
    ...StyleSheet.absoluteFill, borderRadius: SIZES.borderRadius,
    borderWidth: 1.5, borderColor: COLORS.inputBorderFocused,
  },
  error: { borderColor: COLORS.error },
  input: { ...fieldStyles.input, backgroundColor: 'transparent', paddingRight: 0, flex: 1 },
  multiline: { minHeight: 96, maxHeight: 140, paddingTop: 12, textAlignVertical: 'top' },
  rightBtn: {
    paddingLeft: 8,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  hint: {
    fontSize: SIZES.xs,
    color: COLORS.textMuted,
  },
  hintSuccess: {
    color: COLORS.success,
  },
  hintError: {
    color: COLORS.error,
  },
});
