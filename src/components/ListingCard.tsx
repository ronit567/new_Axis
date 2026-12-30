import React, { useCallback, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, ViewStyle, Animated } from 'react-native';
import { listingGridStyles } from './listingGridStyles';
import { COLORS, FONTS, SIZES } from '../constants/theme';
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

const CARD_SCALE_TO = 0.98;

function ListingCard<T extends Listing | MyListing>({ item, onPress, onSave, meta, style }: Props<T>) {
  // Shared with PressableScale so the image can be choreographed against the
  // same press rather than animated on a second, slightly-out-of-sync timeline.
  const press = useRef(new Animated.Value(1)).current;
  const reducedMotion = useReducedMotion();

  // The card sinks while the photo pushes very slightly *outward*. That
  // opposition is what sells depth: the frame recedes, the artwork stays
  // forward, like glass over a print. Matched to the card's own spring, so
  // both settle together.
  // Built once: a new interpolation node each render makes Animated tear down
  // and rebuild the card's native animation graph.
  const imageScale = useMemo(
    () =>
      press.interpolate({
        inputRange: [CARD_SCALE_TO, 1],
        outputRange: [1.05, 1],
      }),
    [press],
  );

  const price = item.status === 'sold' && 'soldFor' in item && item.soldFor != null
    ? { ...item, price: item.soldFor }
    : item;
  const handlePress = useCallback(() => onPress(item), [onPress, item]);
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
                transition={220}
              />
            </Animated.View>
          ) : null}
          {item.status === 'sold' && meta !== 'Sold' ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>Sold</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.price} numberOfLines={1} maxFontSizeMultiplier={1.6}>{formatPrice(price)}</Text>
        <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
        {meta ? <Text style={styles.meta} numberOfLines={1}>{meta}</Text> : null}
      </PressableScale>
      {/* Keep Save separate so VoiceOver can focus it independently of the listing. */}
      {onSave && 'saved' in item && (
        <PressableScale
          style={styles.heartBtn}
          onPress={handleSave}
          scaleTo={0.86}
          accessibilityRole="button"
          accessibilityLabel={item.saved ? 'Remove from saved' : 'Save listing'}
        >
          {({ pressed }) => (
            <AnimatedIconToggle
              active={!!item.saved}
              activeName="heart"
              inactiveName={pressed ? 'heart' : 'heart-outline'}
              activeColor="#E0314B"
              inactiveColor={COLORS.white}
              size={22}
              iconStyle={styles.heart}
            />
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
  heart: {
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  price: {
    marginTop: 8,
    fontSize: SIZES.base,
    lineHeight: 20,
    letterSpacing: -0.17,
    fontFamily: FONTS.bold,
    color: COLORS.text,
  },
  title: {
    fontSize: SIZES.md,
    lineHeight: 18,
    color: COLORS.textSecondary,
  },
  meta: {
    fontSize: SIZES.sm,
    lineHeight: 16,
    color: COLORS.textMuted,
  },
});
