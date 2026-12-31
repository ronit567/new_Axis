import { errorMessage } from '../lib/errors';
import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Animated,
  Easing,
  Keyboard,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NavigationProp } from "@react-navigation/native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { COLORS, FONTS, SIZES } from "../constants/theme";
import { RootStackParamList, Listing, ListingCondition } from "../types";
import { useSearchListings } from "../hooks/useListings";
import { useToggleSaved } from "../hooks/useSavedListings";
import { useAccountGate } from "../hooks/useAccountGate";
import { useReducedMotion } from "../hooks/useReducedMotion";

import { listingGridStyles } from "../components/listingGridStyles";
import ListingCard from "../components/ListingCard";
import ListingCardSkeleton from "../components/ListingCardSkeleton";
import ErrorState from "../components/ErrorState";
import EmptyState from "../components/EmptyState";
import BottomSheet from "../components/layout/BottomSheet";
import ScreenHeader from "../components/layout/ScreenHeader";
import PressableScale from "../components/PressableScale";
import PriceFilter, { PRICE_ANY } from "../components/PriceFilter";
import { haptics } from "../lib/haptics";
import { withGridSpacer, isGridSpacer, GridSpacer } from "../lib/gridSpacer";
import { useGridColumns } from "../lib/layout";

import { FLOATING_TAB_BAR_CLEARANCE } from "../components/BottomTabBar";
import { LISTING_CATEGORIES } from "../constants/categories";
const CATEGORY_PHOTOS = {
  Textbooks: require("../../assets/categories/textbooks.jpg"),
  Furniture: require("../../assets/categories/furniture.jpg"),
  Electronics: require("../../assets/categories/electronics.jpg"),
  Clothing: require("../../assets/categories/clothing.jpg"),
  Sports: require("../../assets/categories/sports.jpg"),
  Other: require("../../assets/categories/other.jpg"),
};

export type SearchEntry = "search" | "filters";
type Props = {
  navigation: NavigationProp<RootStackParamList>;
  request?: { entry: SearchEntry };
  visible?: boolean;
};

const CONDITIONS = ["Any", "Like new", "Good", "Fair"];
const SEARCH_TITLE_HEIGHT = 50;
const COLLAPSE_OFFSET = 54;
const EXPAND_OFFSET = 14;
type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

function useFilters(openOnMount: boolean) {
  const [filterMounted, setFilterMounted] = useState(openOnMount);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [condition, setCondition] = useState("Any");
  const [priceMax, setPriceMax] = useState(PRICE_ANY);
  const reset = () => {
    setSelectedCategories([]);
    setCondition("Any");
    setPriceMax(PRICE_ANY);
  };
  return {
    filterMounted, setFilterMounted, selectedCategories, setSelectedCategories,
    condition, setCondition, priceMax, setPriceMax, reset,
  };
}

export default function SearchScreen({ navigation, request, visible = true }: Props) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [showUnfiltered, setShowUnfiltered] = useState(false);
  const [keepFilterSheet, setKeepFilterSheet] = useState(request?.entry === "filters");
  const onClosed = useCallback(() => setKeepFilterSheet(false), []);
  const input = useRef<TextInput>(null);
  const filters = useFilters(request?.entry === "filters");
  const { setFilterMounted } = filters;
  const reduced = useReducedMotion();
  const [titleHeight, setTitleHeight] = useState(SEARCH_TITLE_HEIGHT);
  const [collapsed, setCollapsed] = useState(false);
  const fold = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (request?.entry === "search") input.current?.focus();
    if (request?.entry === "filters") {
      setKeepFilterSheet(true);
      setFilterMounted(true);
    }
  }, [request, setFilterMounted]);
  const openFilters = () => {
    Keyboard.dismiss();
    haptics.tap();
    setKeepFilterSheet(true);
    filters.setFilterMounted(true);
  };
  const browsing = !showUnfiltered && !query.trim() && !filters.filterMounted && !filters.selectedCategories.length
    && filters.condition === "Any" && filters.priceMax === PRICE_ANY;
  useEffect(() => { setCollapsed(false); }, [browsing]);

  useEffect(() => {
    if (reduced) {
      fold.setValue(Number(collapsed));
      return;
    }
    const animation = Animated.timing(fold, {
      toValue: Number(collapsed), duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [collapsed, fold, reduced]);

  const onSearchScroll = useCallback((event: ScrollEvent) => {
    const offset = event.nativeEvent.contentOffset.y;
    // Two thresholds keep a small bounce near the fold from reopening it.
    if (offset >= COLLAPSE_OFFSET) setCollapsed(true);
    else if (offset <= EXPAND_OFFSET) setCollapsed(false);
  }, []);

  const changeQuery = (value: string) => {
    setShowUnfiltered(false);
    setQuery(value);
  };
  const browseCategories = () => {
    Keyboard.dismiss();
    filters.reset();
    changeQuery("");
  };

  return (
    <View style={styles.safe}>
      <View style={{ paddingTop: insets.top }}>
        <Animated.View style={[styles.titleClip, {
          height: fold.interpolate({ inputRange: [0, 1], outputRange: [titleHeight, 0] }),
          opacity: fold.interpolate({ inputRange: [0, 0.75, 1], outputRange: [1, 0, 0] }),
        }]}>
          <View
            style={styles.measuredTitle}
            onLayout={event => setTitleHeight(event.nativeEvent.layout.height)}
            accessibilityElementsHidden={collapsed}
            importantForAccessibility={collapsed ? "no-hide-descendants" : "auto"}
          >
            <ScreenHeader variant="large" title="Search" />
          </View>
        </Animated.View>
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={21} color={COLORS.textSecondary} />
          <TextInput
            style={styles.searchInput}
            ref={input}
            value={query}
            onChangeText={changeQuery}
            placeholder="Search items"
            accessibilityLabel="Search items"
            placeholderTextColor={COLORS.textSecondary}
            returnKeyType="search"
            maxFontSizeMultiplier={1.4}
          />
          {query.length > 0 && (
            <TouchableOpacity
              onPress={() => changeQuery("")}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              style={styles.clear}
            >
              <Ionicons name="close-circle" size={20} color={COLORS.textSecondary} />
            </TouchableOpacity>
          )}
          <View style={styles.searchDivider} />
          <PressableScale
            style={styles.filterBtn}
            onPress={openFilters}
            accessibilityRole="button"
            accessibilityLabel="Filters"
          >
            <Ionicons name="options-outline" size={23} color={COLORS.primary} />
          </PressableScale>
        </View>
      </View>
      {browsing && (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          scrollsToTop={visible}
          automaticallyAdjustKeyboardInsets
          onScroll={onSearchScroll}
          scrollEventThrottle={16}
          testID="search-category-scroll"
          contentContainerStyle={styles.listContent}
        >
          <Text style={styles.browse} accessibilityRole="header" maxFontSizeMultiplier={1.4}>Browse</Text>
          <View style={styles.browseGrid}>
          {LISTING_CATEGORIES.map(category => (
            <PressableScale
              key={category}
              style={styles.category}
              accessibilityRole="button"
              accessibilityLabel={category}
              onPress={() => {
                Keyboard.dismiss();
                haptics.tap();
                filters.setSelectedCategories([category]);
              }}
            >
              <Image source={CATEGORY_PHOTOS[category]} style={styles.categoryPhoto} contentFit="cover" accessible={false} />
              <View style={styles.categoryCaption}>
                <Text style={styles.categoryName} maxFontSizeMultiplier={1.4}>{category}</Text>
                <Ionicons name="chevron-forward" size={14} color={COLORS.primary} accessible={false} />
              </View>
            </PressableScale>
          ))}
          </View>
        </ScrollView>
      )}
      {(!browsing || keepFilterSheet) && (
        <SearchResults
          navigation={navigation}
          query={query}
          filters={filters}
          visible={visible}
          showResults={!browsing}
          onApply={() => setShowUnfiltered(true)}
          onCriteriaChange={() => setShowUnfiltered(false)}
          onClear={browseCategories}
          onClosed={onClosed}
          onScroll={onSearchScroll}
        />
      )}
    </View>
  );
}

type ResultsProps = Props & {
  query: string;
  filters: ReturnType<typeof useFilters>;
  onClear: () => void;
  showResults: boolean;
  onApply: () => void;
  onCriteriaChange: () => void;
  onClosed: () => void;
  onScroll: (event: ScrollEvent) => void;
};

function SearchResults({ navigation, query, filters, onClear, onApply, onCriteriaChange, onClosed, onScroll, visible, showResults }: ResultsProps) {
  const {
    filterMounted, setFilterMounted, selectedCategories, setSelectedCategories,
    condition, setCondition, priceMax, setPriceMax,
  } = filters;

  const {
    data,
    isLoading,
    isPlaceholderData,
    isStale,
    isError,
    error: loadError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useSearchListings(query, {
    categories: selectedCategories.length > 0 ? selectedCategories : undefined,
    priceMax: priceMax < PRICE_ANY ? priceMax : undefined,
    condition: condition === "Any" ? undefined : (condition as ListingCondition),
  });
  // `mutate` is stable across renders; the object useMutation returns is not.
  const { mutate: toggleSaved } = useToggleSaved();
  // Guests search the same listings; the heart asks them to sign in instead.
  const requireAccount = useAccountGate(navigation);
  const onSave = useCallback(
    (item: Listing) => {
      if (!isPlaceholderData && requireAccount("save")) toggleSaved(item);
    },
    [isPlaceholderData, requireAccount, toggleSaved],
  );
  // Same array until the pages change: this screen re-renders on every
  // keystroke, and a fresh array each time makes FlatList redo its work.
  const results = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data]);
  // Columns follow the live window width (src/lib/layout.ts). A short last row
  // is filled with spacer cells so its cards keep their width.
  const columns = useGridColumns();
  const gridData = useMemo(() => withGridSpacer(results, columns), [results, columns]);

  const toggleCategory = (cat: string) =>
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );

  // Applied filters rendered as removable chips in the header row — each knows
  // how to clear just itself. Order: categories, then price, then condition.
  const activeFilters: { key: string; label: string; onRemove: () => void }[] = [
    ...selectedCategories.map((cat) => ({
      key: `cat:${cat}`,
      label: cat,
      onRemove: () => toggleCategory(cat),
    })),
    ...(priceMax < PRICE_ANY
      ? [{ key: "price", label: `Up to $${priceMax}`, onRemove: () => setPriceMax(PRICE_ANY) }]
      : []),
    ...(condition !== "Any"
      ? [{ key: "condition", label: condition, onRemove: () => setCondition("Any") }]
      : []),
  ];

  const loadMore = () => {
    // Not while the previous query's results are standing in: the next page
    // would be the next page of the wrong search.
    if (hasNextPage && !isFetchingNextPage && !isPlaceholderData) fetchNextPage();
  };

  // Search is offset-paginated (see useSearchListings), so hasNextPage means
  // there's at least one more page beyond what's loaded — say "N+" rather
  // than implying results.length is the exact total match count.
  const itemsLabel = `${results.length}${hasNextPage ? "+" : ""} ${
    results.length === 1 && !hasNextPage ? "item" : "items"}`;

  const atTop = useRef(true);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const refreshResults = async () => {
    setPullRefreshing(true);
    try {
      await refetch({ cancelRefetch: false });
    } finally {
      setPullRefreshing(false);
    }
  };
  useEffect(() => {
    // A retained tab does not remount. Refresh a stale first page on return
    // when doing so will not discard pages or move the reader's position.
    if (visible && atTop.current && isStale && data?.pages.length === 1) void refetch({ cancelRefetch: false });
  }, [visible]);

  // Stable so the memoized ListingCard cells don't re-render on each keystroke.
  const keyExtractor = useCallback((item: Listing | GridSpacer) => item.id, []);
  const openListing = useCallback(
    (item: Listing) => navigation.navigate("ListingDetail", { listingId: item.id }),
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
          onSave={onSave}
          style={styles.card}
        />
      ),
    [openListing, onSave],
  );

  const ListFooter = isError ? (
    <ErrorState message={errorMessage(loadError)} onRetry={() => refetch()} />
  ) : isFetchingNextPage ? (
    <View style={styles.footerLoading}>
      <ActivityIndicator color={COLORS.primary} />
    </View>
  ) : null;

  return (
    <>
      {showResults && <>
      <View style={styles.resultsRow}>
        <Text style={styles.resultsCount} maxFontSizeMultiplier={1.5}>
          {isLoading || isPlaceholderData ? "Searching…" :
            itemsLabel}
        </Text>
        <PressableScale style={styles.backToBrowse} onPress={onClear} accessibilityRole="button">
          <Text style={styles.backToBrowseLabel}>Browse categories</Text>
        </PressableScale>
      </View>
      {activeFilters.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={styles.appliedScroll}
          contentContainerStyle={styles.appliedRow}
        >
          {activeFilters.map(f => (
            <PressableScale
              key={f.key}
              style={styles.appliedChip}
              onPress={() => {
                haptics.tap();
                onCriteriaChange();
                f.onRemove();
              }}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${f.label} filter`}
            >
              <Text style={styles.appliedChipText}>{f.label}</Text>
              <Ionicons name="close" size={14} color={COLORS.primary} />
            </PressableScale>
          ))}
        </ScrollView>
      )}
      {isLoading ? (
        <View style={styles.listContent}>
          {[0, 1, 2].map((rowIndex) => (
            <View key={rowIndex} style={styles.row}>
              {/* One skeleton per column, so the real grid lands in the same
                  geometry. */}
              {Array.from({ length: columns }, (_, i) => (
                <ListingCardSkeleton key={i} />
              ))}
            </View>
          ))}
        </View>
      ) : isError && results.length === 0 ? (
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
          automaticallyAdjustKeyboardInsets
          scrollsToTop={visible}
          onScroll={event => {
            atTop.current = event.nativeEvent.contentOffset.y < 24;
            onScroll(event);
          }}
          scrollEventThrottle={16}
          refreshControl={
            <RefreshControl refreshing={pullRefreshing} onRefresh={() => void refreshResults()} tintColor={COLORS.primary} />
          }
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <EmptyState
              icon="search-outline"
              title="No results found. Try a different search."
              ctaLabel="Clear search"
              onCta={onClear}
            />
          }
          ListFooterComponent={ListFooter}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
        />
      )}

      </>}
      <BottomSheet
        visible={filterMounted}
        onClosed={onClosed}
        title="Filters"
        onClose={() => setFilterMounted(false)}
        action={
          <TouchableOpacity
            onPress={() => {
              haptics.tap();
              filters.reset();
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Reset filters"
          >
            <Text style={styles.resetText}>Reset</Text>
          </TouchableOpacity>
        }
        footer={
          <PressableScale
            style={styles.showResultsBtn}
            onPress={() => {
              haptics.impact();
              onApply();
              setFilterMounted(false);
            }}
            scaleTo={0.97}
            accessibilityRole="button"
          >
            <Text style={styles.showResultsText}>
              {isLoading || isPlaceholderData ? "Searching…"
                : results.length ? `Show ${itemsLabel}` : "No items"}
            </Text>
          </PressableScale>
        }
      >
        {/* Category */}
        <Text style={styles.filterLabel}>Category</Text>
        <View style={styles.chipWrap}>
          {LISTING_CATEGORIES.map((cat) => {
            const selected = selectedCategories.includes(cat);
            return (
              <PressableScale
                key={cat}
                hitSlop={4}
                style={[
                  styles.filterChip,
                  selected ? styles.filterChipActive : null,
                ]}
                onPress={() => {
                  haptics.tap();
                  toggleCategory(cat);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    selected ? styles.filterChipTextActive : null,
                  ]}
                >
                  {cat}
                </Text>
              </PressableScale>
            );
          })}
        </View>

        <View style={styles.price}>
          <PriceFilter value={priceMax} onChange={setPriceMax} />
        </View>

        {/* Condition */}
        <Text style={styles.filterLabel}>Condition</Text>
        <View style={styles.chipWrap}>
          {CONDITIONS.map((c) => {
            const selected = condition === c;
            return (
              <PressableScale
                key={c}
                hitSlop={4}
                style={[
                  styles.filterChip,
                  selected ? styles.filterChipActive : null,
                ]}
                onPress={() => {
                  haptics.tap();
                  setCondition(c);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    selected ? styles.filterChipTextActive : null,
                  ]}
                >
                  {c}
                </Text>
              </PressableScale>
            );
          })}
        </View>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.white },
  titleClip: { overflow: "hidden" },
  measuredTitle: { position: "absolute", top: 0, left: 0, right: 0 },
  searchBar: {
    flexDirection: "row", alignItems: "center", backgroundColor: COLORS.surfaceAlt,
    borderRadius: 24, paddingLeft: 14, marginHorizontal: 16, marginTop: 4, marginBottom: 9, minHeight: 48,
  },
  searchInput: { flex: 1, marginLeft: 9, fontSize: SIZES.base, color: COLORS.text, paddingVertical: 0 },
  searchDivider: { height: 24, width: StyleSheet.hairlineWidth, backgroundColor: COLORS.inputBorder },
  clear: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  browse: {
    marginTop: 12, marginBottom: 12, fontSize: 22,
    fontFamily: FONTS.bold, color: COLORS.text, letterSpacing: -0.42,
  },
  browseGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  category: {
    flexGrow: 1, flexBasis: "46%",
    borderRadius: 17, borderCurve: "continuous", backgroundColor: COLORS.surfaceAlt, overflow: "hidden",
  },
  categoryPhoto: { width: "100%", aspectRatio: 1.83, backgroundColor: COLORS.primarySoft },
  categoryCaption: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    gap: 3, minHeight: 41, paddingHorizontal: 11, paddingVertical: 7,
  },
  categoryName: { flexShrink: 1, fontSize: 15, fontFamily: FONTS.semibold, color: COLORS.text },
  backToBrowse: { minHeight: 44, justifyContent: "center", paddingHorizontal: 7 },
  backToBrowseLabel: { color: COLORS.primary, fontSize: 14, fontFamily: FONTS.semibold },
  resultsRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    paddingLeft: 16, paddingRight: 9, marginVertical: 5,
  },
  resultsCount: { fontSize: SIZES.base, fontFamily: FONTS.bold, color: COLORS.text },
  filterBtn: { height: 48, width: 48, alignItems: "center", justifyContent: "center" },
  appliedScroll: { flexGrow: 0 },
  appliedRow: { alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  appliedChip: {
    flexDirection: "row", alignItems: "center", gap: 5, minHeight: 34,
    paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, backgroundColor: COLORS.primaryTint,
  },
  appliedChipText: { fontSize: SIZES.sm, fontFamily: FONTS.semibold, color: COLORS.primary },
  listContent: { paddingHorizontal: 16, paddingBottom: FLOATING_TAB_BAR_CLEARANCE },
  row: listingGridStyles.row,
  card: {
    flex: 1,
  },
  footerLoading: {
    paddingVertical: 20,
    alignItems: "center",
  },
  resetText: {
    fontSize: SIZES.md,
    color: COLORS.primary,
    fontWeight: "500",
  },
  filterLabel: {
    fontSize: SIZES.base, lineHeight: 20, fontFamily: FONTS.semibold, color: COLORS.text, marginBottom: 10,
  },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 26 },
  filterChip: {
    minHeight: 36, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 8,
    borderRadius: 12, borderCurve: "continuous", backgroundColor: COLORS.surfaceAlt,
  },
  filterChipActive: { backgroundColor: COLORS.primary },
  filterChipText: { fontSize: SIZES.md, lineHeight: 18, color: COLORS.text },
  filterChipTextActive: { color: COLORS.white, fontWeight: "600" },
  price: { marginBottom: 18 },
  showResultsBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: SIZES.borderRadius,
    borderCurve: 'continuous',
    minHeight: SIZES.buttonHeight,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  showResultsText: {
    color: COLORS.white,
    fontSize: SIZES.base,
    fontFamily: FONTS.semibold,
  },
});
