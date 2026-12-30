import { memo, useCallback, useMemo } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { BROWSE_CATEGORIES } from '../constants/categories';
import { CATEGORY_ICONS } from '../constants/categoryIcons';
import { COLORS } from '../constants/theme';
import { useListings } from '../hooks/useListings';
import { useSkeletonPulse } from '../hooks/useSkeletonPulse';
import { errorMessage } from '../lib/errors';
import { GridSpacer, isGridSpacer, withGridSpacer } from '../lib/gridSpacer';
import { useGridColumns } from '../lib/layout';
import { Listing } from '../types';
import { FLOATING_TAB_BAR_CLEARANCE } from './BottomTabBar';
import EmptyState from './EmptyState';
import ErrorState from './ErrorState';
import ListingCard from './ListingCard';
import ListingCardSkeleton from './ListingCardSkeleton';
import { listingGridStyles } from './listingGridStyles';

type Props = {
  category: (typeof BROWSE_CATEGORIES)[number];
  active: boolean;
  onOpen: (item: Listing) => void;
  onSave: (item: Listing) => void;
  onPost: () => void;
  onVerticalDrag: (dragging: boolean) => void;
};

const keyExtractor = (item: Listing | GridSpacer) => item.id;

function CategoryFeed({ category, active, onOpen, onSave, onPost, onVerticalDrag }: Props) {
  const {
    data, isLoading, isError, isPaused, error, refetch, refreshFirstPage, isRefetching,
    fetchNextPage, hasNextPage, isFetchingNextPage,
  } = useListings(category === 'All' ? undefined : category);
  const columns = useGridColumns();
  const pulse = useSkeletonPulse(isLoading);
  const grid = useMemo(() => withGridSpacer(data?.pages.flatMap(page => page.items) ?? [], columns),
    [data, columns]);
  const renderItem = useCallback(
    ({ item }: { item: Listing | GridSpacer }) => isGridSpacer(item)
      ? <View style={styles.cell} />
      : <ListingCard item={item} onPress={onOpen} onSave={onSave} />,
    [onOpen, onSave],
  );
  const loadMore = useCallback(() => {
    if (active && hasNextPage && !isFetchingNextPage && !isRefetching && !isError) {
      void fetchNextPage();
    }
  }, [active, hasNextPage, isFetchingNextPage, isRefetching, isError, fetchNextPage]);

  const failure = isError || isPaused ? (
    <ErrorState
      message={isPaused ? 'Check your connection and try again.' : errorMessage(error)}
      onRetry={() => refetch()}
    />
  ) : null;

  return (
    <FlatList
      key={columns}
      testID={`feed-${category}`}
      data={grid}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      numColumns={columns}
      columnWrapperStyle={listingGridStyles.row}
      contentContainerStyle={styles.content}
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      windowSize={7}
      scrollsToTop={active}
      showsVerticalScrollIndicator={false}
      directionalLockEnabled
      onScrollBeginDrag={() => onVerticalDrag(true)}
      onScrollEndDrag={() => onVerticalDrag(false)}
      ListEmptyComponent={isLoading ? (
        <View>
          {[0, 1, 2].map(row => (
            <View key={row} style={listingGridStyles.row}>
              {Array.from({ length: columns }, (_, i) => (
                <ListingCardSkeleton key={i} animatedValue={pulse} />
              ))}
            </View>
          ))}
        </View>
      ) : failure ?? (
        <EmptyState
          icon={CATEGORY_ICONS[category]}
          title={`No ${category === 'All' ? 'listings' : category.toLowerCase()} yet`}
          ctaLabel="Post"
          onCta={onPost}
        />
      )}
      ListFooterComponent={isFetchingNextPage ? (
        <ActivityIndicator style={styles.loading} color={COLORS.primary} />
      ) : grid.length ? failure : null}
      refreshControl={
        <RefreshControl
          refreshing={!!isRefetching && !isFetchingNextPage}
          onRefresh={refreshFirstPage}
          tintColor={COLORS.primary}
          colors={[COLORS.primary]}
        />
      }
      onEndReachedThreshold={0.4}
      onEndReached={loadMore}
    />
  );
}

export default memo(CategoryFeed);

const styles = StyleSheet.create({
  content: { paddingTop: 16, paddingHorizontal: 20, paddingBottom: FLOATING_TAB_BAR_CLEARANCE },
  cell: { flex: 1 },
  loading: { paddingVertical: 20 },
});
