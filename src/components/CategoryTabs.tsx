import { memo, useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, Text, View, type LayoutRectangle, type NativeScrollEvent } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BROWSE_CATEGORIES } from '../constants/categories';
import { COLORS } from '../constants/theme';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { haptics } from '../lib/haptics';
import PressableScale from './PressableScale';

const GUTTER = 16;
const FADE_WIDTH = 16;
const REVEAL_TRAILING = 32;
const CLEAR = 'rgba(255,255,255,0)';

type Props = {
  index: number;
  onSelect: (index: number) => void;
};

function CategoryTabs({ index, onSelect }: Props) {
  const [width, setWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const row = useRef<ScrollView>(null);
  const layouts = useRef<LayoutRectangle[]>([]);
  const offset = useRef(0);
  const scrollX = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  const end = Math.max(0, contentWidth - width);

  useEffect(() => {
    const pill = layouts.current[index];
    if (!pill || !width || end === 0) return;
    const left = pill.x - GUTTER;
    const right = pill.x + pill.width + REVEAL_TRAILING;
    const target = left < offset.current ? left : right > offset.current + width ? right - width : offset.current;
    const clamped = Math.max(0, Math.min(end, target));
    if (Math.abs(clamped - offset.current) > 1) {
      row.current?.scrollTo({ x: clamped, animated: !reduced });
    }
  }, [index, width, end, reduced]);

  return (
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      <Animated.ScrollView
        ref={row}
        horizontal
        directionalLockEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        scrollsToTop={false}
        onContentSizeChange={content => setContentWidth(content)}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
          useNativeDriver: true,
          listener: event => { offset.current = (event.nativeEvent as NativeScrollEvent).contentOffset.x; },
        })}
        contentContainerStyle={styles.content}
      >
        {BROWSE_CATEGORIES.map((category, position) => {
          const selected = index === position;
          return (
            <PressableScale
              key={category}
              style={[styles.tab, selected && styles.selectedTab]}
              onLayout={event => { layouts.current[position] = event.nativeEvent.layout; }}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={category}
              onPress={() => {
                if (selected) return;
                haptics.tap();
                onSelect(position);
              }}
            >
              <Text style={[styles.label, selected && styles.selectedLabel]} maxFontSizeMultiplier={1.5}>{category}</Text>
            </PressableScale>
          );
        })}
      </Animated.ScrollView>
      {width > 0 && end > 0 && (
        <>
          <Animated.View pointerEvents="none" style={[styles.fade, { left: 0, opacity: scrollX.interpolate({
            inputRange: [0, Math.min(end, FADE_WIDTH)], outputRange: [0, 1], extrapolate: 'clamp',
          }) }]}>
            <LinearGradient colors={[COLORS.white, CLEAR]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
          </Animated.View>
          <Animated.View pointerEvents="none" style={[styles.fade, { right: 0, opacity: scrollX.interpolate({
            inputRange: [Math.max(0, end - FADE_WIDTH), end], outputRange: [1, 0], extrapolate: 'clamp',
          }) }]}>
            <LinearGradient colors={[CLEAR, COLORS.white]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
          </Animated.View>
        </>
      )}
    </View>
  );
}

export default memo(CategoryTabs);

const styles = StyleSheet.create({
  content: { paddingHorizontal: GUTTER, paddingVertical: 4, gap: 8 },
  tab: {
    minHeight: 44, minWidth: 50, paddingHorizontal: 11, justifyContent: 'center', alignItems: 'center',
    borderRadius: 999, backgroundColor: COLORS.surfaceAlt,
  },
  selectedTab: { backgroundColor: COLORS.primary },
  label: { color: COLORS.text, fontSize: 13, fontWeight: '600' },
  selectedLabel: { color: COLORS.white },
  fade: { position: 'absolute', top: 0, bottom: 0, width: FADE_WIDTH },
});
