import { errorMessage } from '../lib/errors';
import { useCallback, useMemo } from 'react';
import {
  View,
  StyleSheet,
  Animated,
} from 'react-native';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import { NavigationProp } from '@react-navigation/native';
import SignInRequired from '../components/SignInRequired';
import { useAuth } from '../context/AuthContext';
import { listingGridStyles } from '../components/listingGridStyles';
import ListingCard from '../components/ListingCard';
import ListingCardSkeleton from '../components/ListingCardSkeleton';
import ErrorState from '../components/ErrorState';
import EmptyState from '../components/EmptyState';
import { useSkeletonPulse } from '../hooks/useSkeletonPulse';
import { useSavedListings, useToggleSaved } from '../hooks/useSavedListings';
import { withGridSpacer, isGridSpacer, GridSpacer } from '../lib/gridSpacer';
import { useGridColumns } from '../lib/layout';
import { RootStackParamList, Listing } from '../types';
import ScrollHairline from '../components/layout/ScrollHairline';
import { useScrollHairline } from '../hooks/useScrollHairline';

type Props = {
  navigation: NavigationProp<RootStackParamList>;
};

export default function SavedScreen({ navigation }: Props) {
  const { isGuest } = useAuth();
  if (isGuest) {
    return (
      <SignInRequired
        title="Saved"
        icon="heart-outline"
        heading="Keep the things you like"
        body="Sign in to save listings and come back to them here."
        onSignIn={() => navigation.navigate('SignIn')}
        onCreateAccount={() => navigation.navigate('CreateAccount')}
        onBack={() => navigation.goBack()}
      />
    );
  }
  return <SavedListings navigation={navigation} />;
}

function SavedListings({ navigation }: Props) {
  const { data, isLoading, isError, error: loadError, refetch } = useSavedListings();
  // `mutate` is stable across renders; the object useMutation returns is not.
  const { mutate: toggleSaved } = useToggleSaved();
  const savedItems = useMemo(() => data ?? [], [data]);
  // Columns follow the live window width (src/lib/layout.ts). A short last row
  // is filled with spacer cells so its cards keep their width.
  const columns = useGridColumns();
  const gridData = useMemo(() => withGridSpacer(savedItems, columns), [savedItems, columns]);
  const pulseAnim = useSkeletonPulse(isLoading);

  const { onScroll, hairlineOpacity } = useScrollHairline();

  // Stable so the memoized ListingCard cells skip re-rendering.
  const keyExtractor = useCallback((item: { id: string }) => item.id, []);
  const openListing = useCallback(
    (item: Listing) => navigation.navigate('ListingDetail', { listingId: item.id }),
    [navigation],
  );
  const renderItem = useCallback(
    ({ item }: { item: Listing | GridSpacer }) =>
      isGridSpacer(item) ? (
        <View style={styles.card} />
      ) : (
        <ListingCard
          item={item}
          onPress={openListing}
          onSave={toggleSaved}
          style={styles.card}
        />
      ),
    [openListing, toggleSaved],
  );

  return (
    // fullWidth: a grid should gain columns on a wide window, not margins.
    <Screen fullWidth background="surface" edges={['top', 'bottom']}>
      {/* Fixed header block with a scroll hairline pinned to its bottom
          edge. */}
      <View style={styles.headerBlock}>
        <ScreenHeader variant="large" title="Saved" onBack={() => navigation.goBack()} />

        <ScrollHairline opacity={hairlineOpacity} />
      </View>

      {isLoading ? (
        <View style={styles.listContent}>
          {[0, 1, 2].map(rowIndex => (
            <View key={rowIndex} style={styles.row}>
              {/* One skeleton per column, so the real grid lands in the same
                  geometry. */}
              {Array.from({ length: columns }, (_, i) => (
                <ListingCardSkeleton key={i} animatedValue={pulseAnim} />
              ))}
            </View>
          ))}
        </View>
      ) : isError && data === undefined ? (
        <ErrorState
          message={errorMessage(loadError, "Something went wrong. Please try again.")}
          onRetry={() => refetch()}
        />
      ) : (
        <Animated.FlatList
          data={gridData}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          // Keyed on the column count: FlatList throws if numColumns changes
          // on a mounted list, and iPadOS resizes the window live.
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
          ListEmptyComponent={
            <EmptyState
              icon="heart-outline"
              title="No saved items yet. Tap the heart on any listing to save it here."
              ctaLabel="Browse listings"
              onCta={() => navigation.goBack()}
            />
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    position: 'relative',
    zIndex: 1,
  },
  listContent: {
    paddingTop: 12,
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  row: listingGridStyles.row,
  card: {
    flex: 1,
  },
});
