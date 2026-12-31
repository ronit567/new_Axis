import { useMemo, useRef, type ReactNode } from 'react';
import { Animated, PanResponder, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../../constants/theme';
import { SPRING } from '../../constants/motion';

const REPLY_THRESHOLD = 48;
const REPLY_TRAVEL = 60;
const EDGE_GUTTER = 24;

export default function ReplyGesture({
  children,
  onReply,
  reduced,
  sent,
}: {
  children: ReactNode;
  onReply?: () => void;
  reduced: boolean;
  sent: boolean;
}) {
  const offset = useRef(new Animated.Value(0)).current;
  const opacity = offset.interpolate({
    inputRange: [0, REPLY_THRESHOLD], outputRange: [0, 1], extrapolate: 'clamp',
  });
  const responder = useMemo(() => {
    const reset = () => {
      if (reduced) offset.setValue(0);
      else Animated.spring(offset, { toValue: 0, ...SPRING.snap, useNativeDriver: true }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (event, { dx, dy }) =>
        !!onReply && event.nativeEvent.pageX - dx > EDGE_GUTTER && dx > 12 && dx > Math.abs(dy) * 1.5,
      onPanResponderMove: (_event, { dx }) => offset.setValue(Math.max(0, Math.min(REPLY_TRAVEL, dx))),
      onPanResponderRelease: (_event, { dx }) => {
        reset();
        if (dx >= REPLY_THRESHOLD) onReply?.();
      },
      onPanResponderTerminate: reset,
    });
  }, [offset, onReply, reduced]);

  return (
    <View {...responder.panHandlers} style={[styles.wrap, sent ? styles.sent : styles.received]}>
      <Animated.View pointerEvents="none" accessible={false} style={[styles.icon, { opacity }]}>
        <Ionicons name="arrow-undo" size={17} color={COLORS.primary} />
      </Animated.View>
      <Animated.View style={[
        styles.content,
        sent ? styles.sent : styles.received,
        !reduced && { transform: [{ translateX: offset }] },
      ]}>
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%' },
  content: { width: '100%' },
  sent: { alignItems: 'flex-end' },
  received: { alignItems: 'flex-start' },
  icon: { position: 'absolute', left: 14, top: 12 },
});
