import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SHADOWS } from '../constants/theme';
import PressableScale from './PressableScale';

const AUTO_HIDE_MS = 2000;
const TOOLTIP_WIDTH = 128;

export default function VerifiedTick({ size = 18 }: { size?: number }) {
  const [open, setOpen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  const handlePress = () => {
    setOpen(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setOpen(false), AUTO_HIDE_MS);
  };

  return (
    <View style={styles.wrap}>
      <PressableScale
        onPress={handlePress}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        scaleTo={0.92}
        accessibilityRole="button"
        accessibilityLabel="Verified student"
      >
        {({ pressed }) => (
          <Ionicons name={pressed || open ? 'checkmark-circle' : 'checkmark-circle-outline'}
            size={size} color={COLORS.primary} />
        )}
      </PressableScale>
      {open && (
        <View style={[styles.tooltip, { top: size + 7 }]} pointerEvents="none">
          <View style={[styles.arrow, { marginRight: (size - 10) / 2 }]} />
          <View style={styles.tooltipBubble}>
            <Text style={styles.tooltipText}>Verified student</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
  },
  tooltip: {
    position: 'absolute',
    right: 0,
    width: TOOLTIP_WIDTH,
    alignItems: 'flex-end',
    zIndex: 20,
    elevation: 20,
  },
  tooltipBubble: {
    alignItems: 'center',
    backgroundColor: COLORS.primaryDark,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    ...SHADOWS.raised,
  },
  tooltipText: {
    color: COLORS.white,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  arrow: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderBottomWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: COLORS.primaryDark,
    marginBottom: -1,
  },
});
