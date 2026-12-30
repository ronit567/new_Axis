import { memo, useCallback, useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { BROWSE_CATEGORIES } from '../constants/categories';
import { CATEGORY_ICONS } from '../constants/categoryIcons';
import { COLORS } from '../constants/theme';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { haptics } from '../lib/haptics';

const TAB_WIDTH = 88;
const FIRST_CENTER = 32; // 20pt margin + half the icon
const LEADING_OFFSET = FIRST_CENTER - TAB_WIDTH / 2;
const TRAILING_SPACE = 14;
const MARKER_WIDTH = 22;
export const CATEGORY_HEIGHT = 76;

type Props = {
  progress?: Animated.Value;
  index: number;
  onSelect: (index: number) => void;
};

function CategoryTabs({ index, onSelect, progress }: Props) {
  const iconOpacity = progress?.interpolate({ inputRange: [0, 0.6], outputRange: [1, 0], extrapolate: 'clamp' });
  const labelOffset = progress?.interpolate({ inputRange: [0, 1], outputRange: [0, 3] }) ?? 0;
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const row = useRef<ScrollView>(null);
  const scrollX = useRef(new Animated.Value(0)).current;
  const marker = useRef(new Animated.Value(index * TAB_WIDTH)).current;
  const end = Math.max(0, LEADING_OFFSET + BROWSE_CATEGORIES.length * TAB_WIDTH + TRAILING_SPACE - width);

  const center = useCallback((position: number) => {
    const x = FIRST_CENTER + position * TAB_WIDTH - width / 2;
    row.current?.scrollTo({ x: Math.max(0, Math.min(end, x)), animated: !reduced });
  }, [width, end, reduced]);

  useEffect(() => {
    center(index);
    const toValue = index * TAB_WIDTH;
    if (reduced) {
      marker.setValue(toValue);
      return;
    }
    const slide = Animated.timing(marker, {
      toValue, duration: 280, easing: Easing.bezier(0.3, 0.8, 0.3, 1), useNativeDriver: true,
    });
    slide.start();
    return () => slide.stop();
  }, [index, marker, reduced, center]);

  return (
    <View style={styles.container}>
      <Animated.ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollsToTop={false}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
          useNativeDriver: true,
        })}
        contentContainerStyle={styles.content}
      >
        {BROWSE_CATEGORIES.map((category, position) => {
          const selected = index === position;
          return (
            <Pressable
              key={category}
              style={[styles.tab, position === 0 && styles.first]}
              accessibilityRole="tab"
              accessibilityLabel={category}
              accessibilityState={{ selected }}
              onPress={() => {
                haptics.tap();
                if (selected) center(position);
                else onSelect(position);
              }}
            >
              <Animated.View style={{ height: 24, opacity: iconOpacity }}>
                <Ionicons
                  name={CATEGORY_ICONS[category]}
                  size={24}
                  color={selected ? COLORS.primary : '#8A8A92'}
                />
              </Animated.View>
              <Animated.Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.12}
                adjustsFontSizeToFit
                style={[styles.label, selected && styles.selected, { transform: [{ translateY: labelOffset }] }]}
              >
                {category}
              </Animated.Text>
            </Pressable>
          );
        })}
        <Animated.View
          pointerEvents="none"
          style={[styles.marker, { transform: [{ translateX: marker }] }]}
        />
      </Animated.ScrollView>
      {end > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[styles.fade, {
            opacity: scrollX.interpolate({
              inputRange: [end - 16, end], outputRange: [1, 0], extrapolate: 'clamp',
            }),
          }]}
        >
          <LinearGradient
            colors={['rgba(255,255,255,0)', COLORS.white]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      )}
    </View>
  );
}

export default memo(CategoryTabs);

const styles = StyleSheet.create({
  container: { height: CATEGORY_HEIGHT },
  content: { paddingRight: TRAILING_SPACE },
  first: { marginLeft: LEADING_OFFSET },
  tab: { width: TAB_WIDTH, alignItems: 'center', paddingTop: 13, gap: 8 },
  label: {
    color: '#6E6E76', fontSize: 13, lineHeight: 16, fontWeight: '500', maxWidth: TAB_WIDTH - 4,
  },
  selected: { color: COLORS.primary, fontWeight: '600' },
  marker: {
    position: 'absolute', left: FIRST_CENTER - MARKER_WIDTH / 2, bottom: 3,
    width: MARKER_WIDTH, height: 2.5, borderRadius: 2, backgroundColor: COLORS.primary,
  },
  fade: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 40 },
});
