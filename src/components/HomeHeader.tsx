import { ComponentProps, useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';
import { BlurView, BlurViewProps } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, GRADIENTS } from '../constants/theme';
import { useReducedMotion } from '../hooks/useReducedMotion';
import CategoryTabs, { CATEGORY_HEIGHT } from './CategoryTabs';
import GreetingRow from './GreetingRow';

const EXPANDED = 80;
export const COMPACT = 44;
const COMPACT_TABS = 37;
// The list always starts below the short purple strip. Reserve the rest of
// the expanded header inside its scroll content so folding never moves a row.
export const FEED_INSET = EXPANDED - COMPACT + CATEGORY_HEIGHT;

type Props = Omit<ComponentProps<typeof GreetingRow>, 'progress' | 'collapsed'> & {
  blurTarget: BlurViewProps['blurTarget'];
  collapsed: boolean;
  index: number;
  onSelect: (index: number) => void;
};

export default function HomeHeader({ blurTarget, collapsed, index, onSelect, ...greeting }: Props) {
  const { top } = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(collapsed ? 1 : 0)).current;

  useEffect(() => {
    const toValue = collapsed ? 1 : 0;
    if (reduced) {
      progress.setValue(toValue);
      return;
    }
    const fold = Animated.timing(progress, {
      toValue, duration: 220, easing: Easing.inOut(Easing.ease), useNativeDriver: true,
    });
    fold.start();
    return () => fold.stop();
  }, [progress, reduced, collapsed]);

  const radius = progress.interpolate({ inputRange: [0, 1], outputRange: [28, 0] });
  const move = (offset: number) => progress.interpolate({ inputRange: [0, 1], outputRange: [0, offset] });
  const height = top + EXPANDED;
  return (
    <>
      <Animated.View
        style={[styles.tabs, {
          top: height,
          transform: [{ translateY: move(COMPACT_TABS - FEED_INSET) }],
        }]}
      >
        <BlurView
          intensity={60}
          tint="light"
          blurMethod="dimezisBlurViewSdk31Plus"
          blurTarget={blurTarget}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <Animated.View
          pointerEvents="none"
          style={[styles.backdrop, {
            opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.92] }),
            shadowOpacity: move(0.13),
          }]}
        />
        <CategoryTabs index={index} onSelect={onSelect} progress={progress} />
        <Animated.View pointerEvents="none" style={[styles.line, { opacity: progress }]} />
      </Animated.View>
      <Animated.View
        style={[styles.top, { height, transform: [{ translateY: move(COMPACT - EXPANDED) }] }]}
      >
        <Animated.View style={[styles.clip, {
          borderBottomLeftRadius: radius,
          borderBottomRightRadius: radius,
        }]}>
          <LinearGradient
            colors={GRADIENTS.primaryRadiant}
            start={{ x: 0.4, y: 0 }}
            end={{ x: 0.6, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        <GreetingRow {...greeting} collapsed={collapsed} progress={progress} />
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  top: {
    position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: COLORS.white,
    justifyContent: 'flex-end', paddingBottom: 12, overflow: 'hidden',
  },
  clip: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  tabs: { position: 'absolute', left: 0, right: 0 },
  backdrop: {
    ...StyleSheet.absoluteFill, backgroundColor: COLORS.white,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowRadius: 8,
  },
  line: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(0,0,0,0.10)',
  },
});
