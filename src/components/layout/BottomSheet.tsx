import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, FONTS, SHADOWS, SIZES } from '../../constants/theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { SHEET_MAX_WIDTH } from '../../lib/layout';
import HeaderIconButton from './HeaderIconButton';

type Props = {
  visible: boolean;
  title: string;
  onClose: () => void;
  onClosed?: () => void;
  action?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
};

export default function BottomSheet({ visible, title, onClose, onClosed, action, children, footer }: Props) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  const [height, setHeight] = useState(0);
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (!visible && !mounted) return;
    if (reduced) {
      progress.setValue(visible ? 1 : 0);
      setMounted(visible);
      if (!visible) onClosed?.();
      return;
    }
    if (!mounted) {
      setMounted(true);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: visible ? 260 : 180,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !visible) {
        setMounted(false);
        onClosed?.();
      }
    });
    return () => animation.stop();
  }, [visible, mounted, reduced, progress, onClosed]);

  if (!mounted) return null;
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [height || 600, 0] });
  return (
    <Modal transparent animationType="none" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        pointerEvents={visible ? 'auto' : 'none'}
        onAccessibilityEscape={onClose}
      >
        <Animated.View style={[styles.backdrop, { opacity: progress }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
        </Animated.View>
        <Animated.View
          onLayout={e => setHeight(e.nativeEvent.layout.height)}
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 20), transform: [{ translateY }] }]}
        >
          <View style={styles.grabber} />
          <View style={styles.header}>
            <Text accessibilityRole="header" maxFontSizeMultiplier={1.5} style={styles.title}>{title}</Text>
            {action ?? (
              <HeaderIconButton icon="close" size={22} plain color={COLORS.text} style={styles.close}
                accessibilityLabel={`Close ${title}`} onPress={onClose} />
            )}
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
            contentContainerStyle={styles.content}
          >
            {children}
          </ScrollView>
          {footer}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: COLORS.overlay },
  sheet: {
    width: '100%',
    maxWidth: SHEET_MAX_WIDTH,
    alignSelf: 'center',
    backgroundColor: COLORS.white,
    borderTopLeftRadius: SIZES.borderRadiusXl,
    borderTopRightRadius: SIZES.borderRadiusXl,
    borderCurve: 'continuous',
    paddingHorizontal: 24,
    paddingTop: 12,
    maxHeight: '80%',
    ...SHADOWS.floating,
  },
  grabber: {
    alignSelf: 'center', width: 40, height: 5, borderRadius: 3,
    backgroundColor: COLORS.inputBorder, marginBottom: 14,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 },
  title: { flex: 1, fontSize: SIZES.lg, fontFamily: FONTS.bold, color: COLORS.text },
  close: { marginRight: -8 },
  // Full width so the price slider's shadow isn't clipped.
  scroll: { marginHorizontal: -24 },
  content: { paddingHorizontal: 24 },
});
