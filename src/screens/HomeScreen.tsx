import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  NativeScrollEvent, NativeSyntheticEvent, ScrollView, StyleSheet, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationProp } from '@react-navigation/native';
import { BlurTargetView } from 'expo-blur';
import { StatusBar } from 'expo-status-bar';
import CategoryFeed from '../components/CategoryFeed';
import HomeHeader, { COMPACT } from '../components/HomeHeader';
import { BROWSE_CATEGORIES } from '../constants/categories';
import { COLORS } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import { useAccountGate } from '../hooks/useAccountGate';
import { useUnreadNotificationCount } from '../hooks/useNotifications';
import { useCurrentProfile } from '../hooks/useProfile';
import { useToggleSaved } from '../hooks/useSavedListings';
import { RootStackParamList, Listing } from '../types';

type Props = { navigation: NavigationProp<RootStackParamList> };
type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

export default function HomeScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { isGuest } = useAuth();
  const { data: unreadNotifications = 0 } = useUnreadNotificationCount();
  const { data: profile } = useCurrentProfile();
  const firstName = profile?.name.trim().split(/\s+/)[0] ?? '';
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

  const contentRef = useRef<View>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [index, setIndex] = useState(0);
  const [vertical, setVertical] = useState(false);
  const pager = useRef<ScrollView>(null);
  const swiping = useRef(false);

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
    const page = Math.round(contentOffset.x / layoutMeasurement.width);
    const next = Math.max(0, Math.min(BROWSE_CATEGORIES.length - 1, page));
    setIndex(next);
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <BlurTargetView ref={contentRef} style={{ flex: 1, marginTop: insets.top + COMPACT }}>
        <ScrollView
          testID="category-pager"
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
                  active={index === position}
                  onOpen={onOpen}
                  onSave={onSave}
                  onPost={onPost}
                  onCollapse={setCollapsed}
                  onVerticalDrag={onVerticalDrag}
                />
              )}
            </View>
          ))}
        </ScrollView>
      </BlurTargetView>
      <HomeHeader
        blurTarget={contentRef}
        collapsed={collapsed}
        index={index}
        onSelect={setIndex}
        firstName={firstName}
        avatarUrl={profile?.avatarUrl}
        initials={profile?.initials}
        unreadCount={unreadNotifications}
        onSavedPress={() => navigation.navigate('Saved')}
        onBellPress={() => navigation.navigate('Notifications')}
        onSignInPress={isGuest ? () => navigation.navigate('SignIn') : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.white },
});
