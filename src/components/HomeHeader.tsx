import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CURVE, DURATION } from '../constants/motion';
import { COLORS, FONTS } from '../constants/theme';
import { useReducedMotion } from '../hooks/useReducedMotion';
import CategoryTabs from './CategoryTabs';
import PressableScale from './PressableScale';

type Props = {
  greeting: string;
  index: number;
  onSelect: (index: number) => void;
  onSearch: () => void;
  onFilters: () => void;
  collapsed: boolean;
  children: ReactNode;
};

function FoldSection({ collapsed, progress, children }: {
  collapsed: boolean;
  progress: Animated.Value;
  children: ReactNode;
}) {
  const [height, setHeight] = useState<number>();
  return (
    <Animated.View
      pointerEvents={collapsed ? 'none' : 'auto'}
      accessibilityElementsHidden={collapsed}
      importantForAccessibility={collapsed ? 'no-hide-descendants' : 'auto'}
      style={[styles.clip, height !== undefined && {
        height: progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }),
      }]}
    >
      <Animated.View
        onLayout={event => setHeight(event.nativeEvent.layout.height)}
        style={[
          height !== undefined && styles.measured,
          {
            opacity: progress.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 0, 0] }),
            transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -8] }) }],
          },
        ]}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}

export default function HomeHeader({ greeting, index, onSelect, onSearch, onFilters, collapsed, children }: Props) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      progress.setValue(Number(collapsed));
      return;
    }
    // The rows reclaim layout space, so their heights and opacity share a JS driver.
    const animation = Animated.timing(progress, {
      toValue: Number(collapsed), duration: DURATION.fast, easing: CURVE.decelerate,
      useNativeDriver: false, isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [collapsed, progress, reduced]);

  return (
    <View>
      <View style={styles.identity}>
        <Text accessibilityRole="header" style={styles.greeting} numberOfLines={1} maxFontSizeMultiplier={1.4}>
          {greeting}
        </Text>
        <View style={styles.campus} accessible accessibilityLabel="Western University">
          <Ionicons name="location-outline" size={18} color={COLORS.primary} />
          <Text style={styles.campusLabel} maxFontSizeMultiplier={1.25} numberOfLines={1}>Western University</Text>
        </View>
      </View>
      <FoldSection collapsed={collapsed} progress={progress}>
        <View style={styles.search}>
          <PressableScale style={styles.searchAction} onPress={onSearch} accessibilityRole="button" accessibilityLabel="Search listings">
            <Ionicons name="search-outline" size={21} color={COLORS.textSecondary} />
            <Text style={styles.placeholder} numberOfLines={1} maxFontSizeMultiplier={1.4}>Search campus marketplace</Text>
          </PressableScale>
          <View style={styles.divider} />
          <PressableScale style={styles.filterAction} onPress={onFilters} accessibilityRole="button" accessibilityLabel="Filters">
            <Ionicons name="options-outline" size={23} color={COLORS.primary} />
          </PressableScale>
        </View>
      </FoldSection>
      <CategoryTabs index={index} onSelect={onSelect} />
      <FoldSection collapsed={collapsed} progress={progress}>
        {children}
      </FoldSection>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  measured: { position: 'absolute', top: 0, left: 0, right: 0 },
  identity: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingTop: 5, paddingBottom: 11, gap: 10,
  },
  greeting: { flex: 1, fontFamily: FONTS.bold, color: COLORS.text, fontSize: 28, letterSpacing: -1 },
  campus: { maxWidth: '48%', flexShrink: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  campusLabel: { flexShrink: 1, fontFamily: FONTS.semibold, color: COLORS.text, fontSize: 14 },
  search: {
    flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 6,
    minHeight: 48, borderRadius: 24, backgroundColor: COLORS.surfaceAlt, overflow: 'hidden',
  },
  searchAction: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingLeft: 14, gap: 9 },
  placeholder: { flex: 1, paddingRight: 5, color: COLORS.textSecondary, fontSize: 15 },
  divider: { height: 24, width: StyleSheet.hairlineWidth, backgroundColor: COLORS.inputBorder },
  filterAction: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
