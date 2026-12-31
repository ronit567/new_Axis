import React, { useCallback, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, ViewStyle, Animated } from 'react-native';
import { Image } from 'expo-image';
import { listingGridStyles } from './listingGridStyles';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import { DURATION } from '../constants/motion';
import { Listing, MyListing } from '../types';
import { haptics } from '../lib/haptics';
import { formatPrice } from '../lib/formatPrice';
import { useReducedMotion } from '../hooks/useReducedMotion';
import PressableScale from './PressableScale';
import RemoteImage from './RemoteImage';
import AnimatedIconToggle from './AnimatedIconToggle';

type Props<T extends Listing | MyListing> = {
  item: T;
  // Called with the card's own item, so a screen can pass one stable handler
  // for the whole grid. A closure per card (`() => open(item)`) is a new prop
  // on every render, which makes the React.memo below a no-op.
  onPress: (item: T) => void;
  onSave?: (item: Listing) => void;
  meta?: string;
  style?: ViewStyle;
};

const CARD_SCALE_TO = 0.96;
const TITLE_MAX_SCALE = 1.5;

function ListingCard<T extends Listing | MyListing>({ item, onPress, onSave, meta, style }: Props<T>) {
  // Shared with PressableScale so the image can be choreographed against the
  // same press rather than animated on a second, slightly-out-of-sync timeline.
  const press = useRef(new Animated.Value(1)).current;
  const reducedMotion = useReducedMotion();

  // Counter-scale the photo with the card's spring. Crop the small overshoot
  // after release so the image still fills the frame throughout the press.
  const imageScale = useMemo(
    () =>
      press.interpolate({
        inputRange: [CARD_SCALE_TO, 1],
        outputRange: [1.055, 1],
        extrapolate: 'clamp',
      }),
    [press],
  );

  const price = item.status === 'sold' && 'soldFor' in item && item.soldFor != null
    ? { ...item, price: item.soldFor }
    : item;
  const handlePress = useCallback(() => {
    const uri = item.imageUrls?.[0];
    if (uri && uri !== item.thumbUrls[0]) {
      // Give the hero image a head start while the detail query runs.
      void Image.prefetch(uri, 'memory-disk').catch(() => {});
    }
    onPress(item);
  }, [onPress, item]);
  const handleSave = useCallback(() => {
    haptics.tap();
    if ('saved' in item) onSave?.(item);
  }, [onSave, item]);

  return (
    <View style={[styles.card, style]}>
      <PressableScale
        onPress={handlePress}
        scaleTo={CARD_SCALE_TO}
        scaleValue={press}
        accessibilityRole="button"
      >
        <View style={[listingGridStyles.photo, { backgroundColor: item.imageColor || '#EEE8F8' }]}>
          {item.thumbUrls[0] ? (
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                reducedMotion ? null : { transform: [{ scale: imageScale }] },
              ]}
            >
              <RemoteImage
                uri={item.thumbUrls[0]}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={reducedMotion ? 0 : DURATION.fast}
              />
            </Animated.View>
          ) : null}
          {item.status === 'sold' && meta !== 'Sold' ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>Sold</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.priceRow}>
          <Text style={styles.price} numberOfLines={1} maxFontSizeMultiplier={1.6}>{formatPrice(price)}</Text>
          {meta ? <Text style={styles.meta} numberOfLines={1} maxFontSizeMultiplier={1.4}>{meta}</Text> : null}
        </View>
        <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{item.title}</Text>
      </PressableScale>
      {/* Keep Save separate so VoiceOver can focus it independently of the listing. */}
      {onSave && 'saved' in item && (
        <PressableScale
          style={styles.heartBtn}
          onPress={handleSave}
          scaleTo={0.96}
          accessibilityRole="button"
          accessibilityLabel={item.saved ? 'Remove from saved' : 'Save listing'}
        >
          {({ pressed }) => (
            <View style={styles.heartBacking}>
              <AnimatedIconToggle
                active={!!item.saved}
                activeName="heart"
                inactiveName={pressed ? 'heart' : 'heart-outline'}
                activeColor="#E0314B"
                inactiveColor={COLORS.text}
                size={19}
              />
            </View>
          )}
        </PressableScale>
      )}
    </View>
  );
}

// Memoized so a parent re-render (a category switch, a search keystroke, the
// list window moving during a scroll) doesn't re-render every mounted card.
// With two columns FlatList rebuilds each row's item array per render, so this
// memo is the only thing standing between a parent render and ~40 cards. It
// holds only while the screens pass the same onPress/onSave every time.
export default React.memo(ListingCard) as typeof ListingCard;

const styles = StyleSheet.create({
  card: { flex: 1 },
  badge: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: COLORS.like,
    borderRadius: 5,
    borderCurve: 'continuous',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: {
    color: COLORS.white,
    fontSize: SIZES.xs,
    fontWeight: '700',
  },
  heartBtn: {
    position: 'absolute',
    top: 1,
    right: 1,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heartBacking: {
    width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(255, 255, 255, 0.93)',
    alignItems: 'center', justifyContent: 'center',
  },
  priceRow: {
    marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline',
    justifyContent: 'space-between', columnGap: 5,
  },
  price: {
    flexShrink: 1,
    fontSize: 18,
    lineHeight: 23,
    letterSpacing: -0.17,
    fontFamily: FONTS.bold,
    color: COLORS.text,
  },
  title: {
    fontSize: SIZES.md,
    lineHeight: 18,
    color: COLORS.text,
  },
  meta: {
    fontSize: SIZES.sm,
    lineHeight: 16,
    color: COLORS.textMuted,
  },
});
