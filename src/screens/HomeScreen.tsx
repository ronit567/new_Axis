import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  NativeScrollEvent, NativeSyntheticEvent, ScrollView, StyleSheet, Text, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationProp } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import CategoryFeed from '../components/CategoryFeed';
import HomeHeader from '../components/HomeHeader';
import PressableScale from '../components/PressableScale';
import { BROWSE_CATEGORIES } from '../constants/categories';
import { COLORS, FONTS } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import { useAccountGate } from '../hooks/useAccountGate';
import { useUnreadNotificationCount } from '../hooks/useNotifications';
import { useCurrentProfile } from '../hooks/useProfile';
import { useToggleSaved } from '../hooks/useSavedListings';
import { RootStackParamList, Listing } from '../types';

type Props = {
  navigation: NavigationProp<RootStackParamList>;
  onSearch: (entry: 'search' | 'filters') => void;
  visible?: boolean;
};
type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

const FOLD_DISTANCE = 44;
const REVEAL_DISTANCE = 28;
const TOP_REVEAL_OFFSET = 8;
// Leave room for the viewport to grow when the header folds. A short category
// stays expanded instead of collapsing into a list that no longer scrolls.
const MIN_SCROLL_ROOM = 180;

export default function HomeScreen({ navigation, onSearch, visible = true }: Props) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { isGuest } = useAuth();
  const { data: profile } = useCurrentProfile();
  const firstName = isGuest ? undefined : profile?.name.trim().split(/\s+/, 1)[0];
  const { data: unreadNotifications = 0 } = useUnreadNotificationCount();
  const requireAccount = useAccountGate(navigation);
  const { mutate: toggleSaved } = useToggleSaved();
  const onSave = useCallback((item: Listing) => {
    if (requireAccount('save')) toggleSaved(item);
  }, [requireAccount, toggleSaved]);
  const onPost = useCallback(() => {
    if (requireAccount('sell')) navigation.navigate('CreateListing');
  }, [requireAccount, navigation]);
  const onOpen = useCallback(
    (item: Listing) => navigation.navigate('ListingDetail', { listingId: item.id }),
    [navigation],
  );

  const [index, setIndex] = useState(0);
  const [vertical, setVertical] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const pager = useRef<ScrollView>(null);
  const swiping = useRef(false);
  const fold = useRef<{ collapsed: boolean; anchor: number | null }>({ collapsed: false, anchor: 0 });

  const selectCategory = useCallback((next: number) => {
    if (next === index) return;
    fold.current = { collapsed: false, anchor: null };
    setCollapsed(false);
    setIndex(next);
  }, [index]);

  const onFeedScroll = useCallback(({ contentOffset, contentSize, layoutMeasurement }: NativeScrollEvent, dragging: boolean) => {
    const available = Math.max(0, contentSize.height - layoutMeasurement.height);
    const offset = Math.max(0, Math.min(available, contentOffset.y));
    const state = fold.current;
    // Growing the viewport can clamp the list's offset. Treat that as a layout
    // change rather than an upward gesture, and ignore rubber-band movement.
    const anchor = Math.min(state.anchor ?? offset, available);
    if (state.collapsed) {
      state.anchor = Math.max(anchor, offset);
      if (offset <= TOP_REVEAL_OFFSET || (dragging && state.anchor - offset >= REVEAL_DISTANCE)) {
        fold.current = { collapsed: false, anchor: offset };
        setCollapsed(false);
      }
    } else {
      state.anchor = Math.min(anchor, offset);
      if (available >= MIN_SCROLL_ROOM && offset - state.anchor >= FOLD_DISTANCE) {
        fold.current = { collapsed: true, anchor: offset };
        setCollapsed(true);
      }
    }
  }, []);

  // Taps skip intervening pages. Re-align on resize, keeping the same keyed grids.
  useLayoutEffect(() => {
    swiping.current = false;
    pager.current?.scrollTo({ x: index * width, animated: false });
  }, [index, width]);

  const onVerticalDrag = useCallback((dragging: boolean) => {
    if (dragging) swiping.current = false;
    setVertical(dragging);
  }, []);

  const settlePage = (event: ScrollEvent) => {
    if (!swiping.current || vertical) return;
    swiping.current = false;
    const { contentOffset, layoutMeasurement } = event.nativeEvent;
    if (!layoutMeasurement.width) return;
    const page = Math.round(contentOffset.x / layoutMeasurement.width);
    const next = Math.max(0, Math.min(BROWSE_CATEGORIES.length - 1, page));
    selectCategory(next);
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <HomeHeader
        greeting={firstName ? `Hi, ${firstName}` : 'Hi there'}
        index={index}
        onSelect={selectCategory}
        onSearch={() => onSearch('search')}
        onFilters={() => onSearch('filters')}
        collapsed={collapsed}
      >
        <View style={styles.feedHeader}>
          <Text style={styles.heading} accessibilityRole="header" maxFontSizeMultiplier={1.4}>
            {index === 0 ? 'New at Western' : BROWSE_CATEGORIES[index]}
          </Text>
          {isGuest ? (
            <PressableScale style={styles.signIn} onPress={() => navigation.navigate('SignIn')} accessibilityRole="button">
              <Text style={styles.signInLabel} maxFontSizeMultiplier={1.4}>Sign in</Text>
            </PressableScale>
          ) : (
            <>
              <PressableScale style={styles.iconButton} onPress={() => navigation.navigate('Saved')} accessibilityRole="button" accessibilityLabel="Saved">
                <Ionicons name="heart-outline" size={21} color={COLORS.primary} />
              </PressableScale>
              <PressableScale
                style={styles.iconButton}
                onPress={() => navigation.navigate('Notifications')}
                accessibilityRole="button"
                accessibilityLabel={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : 'Notifications'}
              >
                <Ionicons name="notifications-outline" size={21} color={COLORS.primary} />
                {unreadNotifications > 0 && <View style={styles.dot} />}
              </PressableScale>
            </>
          )}
        </View>
      </HomeHeader>
      <ScrollView
        testID="category-pager"
        style={styles.pager}
        ref={pager}
        horizontal
        pagingEnabled
        directionalLockEnabled
        scrollsToTop={false}
        scrollEnabled={!vertical}
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => { swiping.current = !vertical; }}
        onMomentumScrollEnd={settlePage}
        onScrollEndDrag={event => {
          // A drag released at rest on the page boundary can end without momentum.
          const { velocity, contentOffset, layoutMeasurement } = event.nativeEvent;
          if (velocity?.x === 0 && contentOffset.x % layoutMeasurement.width === 0) {
            settlePage(event);
          }
        }}
      >
        {BROWSE_CATEGORIES.map((category, position) => (
          <View
            key={category}
            style={{ width }}
            accessibilityElementsHidden={position !== index}
            importantForAccessibility={position === index ? 'auto' : 'no-hide-descendants'}
          >
            {Math.abs(position - index) <= 1 && (
              <CategoryFeed
                category={category}
                active={visible && index === position}
                onOpen={onOpen}
                onSave={onSave}
                onPost={onPost}
                onVerticalDrag={onVerticalDrag}
                onFeedScroll={onFeedScroll}
              />
            )}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.white },
  pager: { flex: 1 },
  feedHeader: {
    minHeight: 44, paddingLeft: 16, paddingRight: 10, marginTop: 4,
    flexDirection: 'row', alignItems: 'center',
  },
  heading: { flex: 1, fontFamily: FONTS.bold, color: COLORS.text, fontSize: 23, letterSpacing: -0.55 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 10, right: 10, width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.error },
  signIn: { justifyContent: 'center', minHeight: 44, paddingHorizontal: 8 },
  signInLabel: { fontFamily: FONTS.semibold, color: COLORS.primary, fontSize: 14 },
});
