import { errorMessage } from '../lib/errors';
import { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationProp } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { COLORS, GRADIENTS, SHADOWS, FONTS } from '../constants/theme';
import { FLOATING_TAB_BAR_CLEARANCE } from '../components/BottomTabBar';
import { listingGridStyles } from '../components/listingGridStyles';
import ListingCard from '../components/ListingCard';
import ListingCardSkeleton from '../components/ListingCardSkeleton';
import ErrorState from '../components/ErrorState';
import EmptyState from '../components/EmptyState';
import CategoryChip from '../components/CategoryChip';
import FadeInItem from '../components/FadeInItem';
import GreetingRow from '../components/GreetingRow';
import { haptics } from '../lib/haptics';
import { withGridSpacer, isGridSpacer, GridSpacer } from '../lib/gridSpacer';
import { useGridColumns } from '../lib/layout';
import { useSkeletonPulse } from '../hooks/useSkeletonPulse';
import { useListings } from '../hooks/useListings';
import { useToggleSaved } from '../hooks/useSavedListings';
import { useUnreadNotificationCount } from '../hooks/useNotifications';
import { useCurrentProfile } from '../hooks/useProfile';
import { useAccountGate } from '../hooks/useAccountGate';
import { useAuth } from '../context/AuthContext';
import { RootStackParamList, Listing } from '../types';
import { BROWSE_CATEGORIES } from '../constants/categories';
import ScrollHairline from '../components/layout/ScrollHairline';
import { useScrollHairline } from '../hooks/useScrollHairline';

type Props = {
  navigation: NavigationProp<RootStackParamList>;
};

const CATEGORIES = BROWSE_CATEGORIES;

export default function HomeScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const [activeCategory, setActiveCategory] = useState('All');

  const { onScroll, hairlineOpacity } = useScrollHairline();

  // Hand-rolled search transition (the Search route uses animation: 'none').
  // Home navigates immediately and Search mounts with the exact same header
  // geometry — greeting expanded, full-width bar, no side buttons — then
  // collapses the greeting and grows the buttons in on its own timeline. So
  // the whole entrance (swipe-up + buttons appearing) runs at once on Search.
  const openSearch = (showFilters?: boolean) => {
    navigation.navigate('Search', showFilters ? { showFilters } : undefined);
  };

  const category = activeCategory === 'All' ? undefined : activeCategory;
  const {
    data,
    isLoading,
    isError,
    error: loadError,
    refetch,
    refreshFirstPage,
    isRefetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useListings(category);
  // `mutate` is stable across renders; the object useMutation returns is not.
  const { mutate: toggleSaved } = useToggleSaved();
  // A guest browses the same feed; the heart asks them to sign in instead.
  const { isGuest } = useAuth();
  const requireAccount = useAccountGate(navigation);
  const onSave = useCallback(
    (item: Listing) => {
      if (requireAccount('save')) toggleSaved(item);
    },
    [requireAccount, toggleSaved],
  );
  const { data: unreadNotifications = 0 } = useUnreadNotificationCount();
  const { data: profile } = useCurrentProfile();
  const firstName = profile?.name.trim().split(/\s+/)[0] ?? '';

  // Same array until the pages change, so FlatList sees unchanged data when
  // something unrelated re-renders this screen.
  const listings = useMemo(() => data?.pages.flatMap(page => page.items) ?? [], [data]);
  // Columns follow the live window width: 2 on a phone, up to 5 on a landscape
  // 13" iPad (src/lib/layout.ts). A short last row is filled with spacer cells
  // so its cards keep their width instead of stretching across the row.
  const columns = useGridColumns();
  const gridData = useMemo(() => withGridSpacer(listings, columns), [listings, columns]);

  const pulseAnim = useSkeletonPulse(isLoading);

  const loadMore = () => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  };

  // Stable across re-renders so the memoized ListingCard cells don't re-render
  // when unrelated parent state changes (e.g. a category switch).
  const openListing = useCallback(
    (item: Listing) => navigation.navigate('ListingDetail', { listingId: item.id }),
    [navigation],
  );
  const renderItem = useCallback(
    ({ item, index }: { item: Listing | GridSpacer; index: number }) =>
      isGridSpacer(item) ? (
        <View style={styles.card} />
      ) : (
        <FadeInItem index={index} style={styles.card}>
          <ListingCard
            item={item}
            onPress={openListing}
            onSave={onSave}
          />
        </FadeInItem>
      ),
    [openListing, onSave],
  );

  const keyExtractor = useCallback((item: Listing | GridSpacer) => item.id, []);

  const ListHeader = (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>For you</Text>
      {/* Was a bare TouchableOpacity with no onPress — it rendered as a live
          control but did nothing on tap. Routed to Search, which is the
          browse-everything surface this label promises. */}
      <TouchableOpacity
        onPress={() => {
          haptics.tap();
          openSearch();
        }}
        hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
        accessibilityRole="button"
        accessibilityLabel="See all listings"
      >
        <Text style={styles.seeAll}>See all</Text>
      </TouchableOpacity>
    </View>
  );

  const ListFooter = isError ? (
    <ErrorState message={errorMessage(loadError)} onRetry={() => refetch()} />
  ) : isFetchingNextPage ? (
    <View style={styles.footerLoading}>
      <ActivityIndicator color={COLORS.primary} />
    </View>
  ) : null;

  return (
    <View style={styles.safe}>
      <StatusBar style="light" />

      {/* Fixed header block (purple header + category chips). The scroll
          hairline pins to its bottom edge so list content gains a defining
          line as it slides under. */}
      <View style={styles.headerBlock}>
      {/* Purple curved header */}
      <LinearGradient
        colors={GRADIENTS.primaryRadiant}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.purpleHeader, { paddingTop: insets.top + 8 }]}
      >
        <GreetingRow
          avatarUrl={profile?.avatarUrl}
          initials={profile?.initials ?? ''}
          firstName={firstName}
          unreadCount={unreadNotifications}
          onBellPress={() => navigation.navigate('Notifications')}
          onSignInPress={isGuest ? () => navigation.navigate('SignIn') : undefined}
        />

        {/* Search Bar — filters live inside Search, not here. */}
        <View style={styles.searchRow}>
          <TouchableOpacity
            style={styles.searchBar}
            onPress={() => openSearch()}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Search listings"
          >
            <Ionicons name="search-outline" size={17} color={COLORS.textMuted} />
            <Text style={styles.searchPlaceholder}>Search textbooks, furniture...</Text>
          </TouchableOpacity>
        </View>
      </LinearGradient>

      {/* Category chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.categoryScroll}
        contentContainerStyle={styles.categoryRow}
      >
        {CATEGORIES.map(cat => (
          <CategoryChip
            key={cat}
            label={cat}
            active={activeCategory === cat}
            onPress={() => {
              haptics.tap();
              setActiveCategory(cat);
            }}
          />
        ))}
      </ScrollView>

      <ScrollHairline opacity={hairlineOpacity} />
      </View>

      {/* Content: loading skeleton / error / listing grid */}
      {isLoading ? (
        <ScrollView style={styles.contentArea} contentContainerStyle={styles.listContent}>
          {ListHeader}
          {[0, 1, 2].map(rowIndex => (
            <View key={rowIndex} style={styles.row}>
              {/* One skeleton per column, so the real grid lands in the same
                  geometry instead of jumping from 2 across to 4. */}
              {Array.from({ length: columns }, (_, i) => (
                <ListingCardSkeleton key={i} animatedValue={pulseAnim} />
              ))}
            </View>
          ))}
        </ScrollView>
      ) : isError && listings.length === 0 ? (
        <ErrorState
          message={errorMessage(loadError, "Something went wrong. Please try again.")}
          onRetry={() => refetch()}
        />
      ) : (
        <Animated.FlatList
          style={styles.contentArea}
          data={gridData}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          // FlatList throws if numColumns changes on a mounted list, and iPadOS
          // resizes the window live; keying on it remounts across a breakpoint.
          key={`grid-${columns}`}
          numColumns={columns}
          columnWrapperStyle={styles.row}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          showsVerticalScrollIndicator={false}
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={listings.length > 0 ? ListHeader : null}
          ListFooterComponent={ListFooter}
          ListEmptyComponent={
            <EmptyState
              icon="storefront-outline"
              title={`No listings in ${activeCategory} yet.`}
              ctaLabel="Browse all listings"
              onCta={() => setActiveCategory('All')}
            />
          }
          refreshControl={
            <RefreshControl
              refreshing={isRefetching && !isFetchingNextPage}
              onRefresh={refreshFirstPage}
              tintColor={COLORS.primary}
              colors={[COLORS.primary]}
            />
          }
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.surfaceAlt,
  },
  headerBlock: {
    // Relative anchor for the absolutely-positioned scroll hairline; adds no
    // padding/margin so the header geometry is unchanged.
    position: 'relative',
    zIndex: 1,
  },
  purpleHeader: {
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    borderCurve: 'continuous',
    paddingBottom: 18,
    ...SHADOWS.floating,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    gap: 10,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.white,
    borderRadius: 24,
    borderCurve: 'continuous',
    paddingHorizontal: 16,
    height: 48,
    gap: 8,
    ...SHADOWS.card,
  },
  searchPlaceholder: {
    flex: 1,
    color: COLORS.textMuted,
    fontSize: 14,
  },
  categoryScroll: {
    flexGrow: 0,
    marginBottom: 16,
  },
  categoryRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingTop: 16,
    gap: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 17,
    fontFamily: FONTS.bold,
    color: COLORS.text,
  },
  seeAll: {
    fontSize: 13,
    color: COLORS.primary,
    fontWeight: '500',
  },
  contentArea: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingBottom: FLOATING_TAB_BAR_CLEARANCE,
  },
  row: listingGridStyles.row,
  card: {
    flex: 1,
  },
  footerLoading: {
    paddingVertical: 20,
    alignItems: 'center',
  },
});
