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
import { RootStackParamList, Listing } from "../types";
import { useListingCategoryCounts, useSearchListings } from "../hooks/useListings";
import { useToggleSaved } from "../hooks/useSavedListings";
import { useAccountGate } from "../hooks/useAccountGate";
import { useReducedMotion } from "../hooks/useReducedMotion";

import { listingGridStyles } from "../components/listingGridStyles";
import ListingCard from "../components/ListingCard";
import ListingCardSkeleton from "../components/ListingCardSkeleton";
import ErrorState from "../components/ErrorState";
import EmptyState from "../components/EmptyState";
import ScreenHeader from "../components/layout/ScreenHeader";
import PressableScale from "../components/PressableScale";
import SearchAlertAction from "../components/search/SearchAlertAction";
import DiscoveryListings from "../components/DiscoveryListings";
import { useRecentSearches } from "../hooks/useRecentSearches";
import SearchFilterSheet, {
  FILTER_GROUPS, SORTS, SearchChip, priceLabel, useFilters, type FilterGroup,
} from "../components/search/SearchFilterSheet";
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

const SEARCH_TITLE_HEIGHT = 50;
const COLLAPSE_OFFSET = 54;
const EXPAND_OFFSET = 14;
type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

export default function SearchScreen({ navigation, request, visible = true }: Props) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const history = useRecentSearches();
  const [showUnfiltered, setShowUnfiltered] = useState(false);
  const [keepFilterSheet, setKeepFilterSheet] = useState(request?.entry === "filters");
  const onClosed = useCallback(() => setKeepFilterSheet(false), []);
  const input = useRef<TextInput>(null);
  const filters = useFilters(request?.entry === "filters");
  const { setFilterMounted, setSheet } = filters;
  const reduced = useReducedMotion();
  const [titleHeight, setTitleHeight] = useState(SEARCH_TITLE_HEIGHT);
  const [collapsed, setCollapsed] = useState(false);
  const fold = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (request?.entry === "search") input.current?.focus();
    if (request?.entry === "filters") {
      setSheet("Filters");
      setKeepFilterSheet(true);
      setFilterMounted(true);
    }
  }, [request, setFilterMounted, setSheet]);
  const openFilters = (group: FilterGroup) => {
    Keyboard.dismiss();
    setFocused(false);
    haptics.tap();
    setSheet(group);
    setKeepFilterSheet(true);
    setFilterMounted(true);
  };
  const browsing = !query.trim() && !filters.filterMounted &&
    (focused || (!showUnfiltered && !filters.hasFilters && filters.sort === "relevance"));
  const { data: categoryCounts } = useListingCategoryCounts(browsing && visible);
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
    setFocused(false);
    filters.reset();
    changeQuery("");
  };
  const selectCategory = (category: string) => {
    Keyboard.dismiss();
    setFocused(false);
    haptics.tap();
    changeQuery("");
    filters.setSelectedCategories([category]);
  };
  const submitQuery = (value: string) => {
    Keyboard.dismiss();
    setFocused(false);
    setQuery(value);
    if (value.trim()) history.remember(value);
    else setShowUnfiltered(true);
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
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={() => submitQuery(query)}
            autoCorrect={false}
            maxLength={120}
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
            onPress={() => openFilters("Filters")}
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
          {history.entries.length > 0 && (
            <View>
              <View style={styles.historyHeader}>
                <Text style={styles.browse} accessibilityRole="header">Recent searches</Text>
                <PressableScale style={styles.backToBrowse} onPress={history.clear} accessibilityRole="button"
                  accessibilityLabel="Clear recent searches">
                  <Text style={styles.backToBrowseLabel}>Clear</Text>
                </PressableScale>
              </View>
              <View style={styles.suggestions}>
                {history.entries.map(entry => (
                  <SearchChip key={entry} icon="time-outline" label={entry} onPress={() => submitQuery(entry)} />
                ))}
              </View>
            </View>
          )}
          <Text style={styles.browse} accessibilityRole="header" maxFontSizeMultiplier={1.4}>Browse</Text>
          <View style={styles.browseGrid}>
          {LISTING_CATEGORIES.map(category => (
            <PressableScale
              key={category}
              style={styles.category}
              accessibilityRole="button"
              accessibilityLabel={categoryCounts ? `${category}, ${countLabel(categoryCounts[category] ?? 0)}` : category}
              onPress={() => selectCategory(category)}
            >
              <Image source={CATEGORY_PHOTOS[category]} style={styles.categoryPhoto} contentFit="cover" accessible={false} />
              <View style={styles.categoryCaption}>
                <View style={styles.categoryTitle}>
                  <Text style={styles.categoryName} maxFontSizeMultiplier={1.4}>{category}</Text>
                  {categoryCounts && (
                    <Text style={styles.categoryCount}>{countLabel(categoryCounts[category] ?? 0)}</Text>
                  )}
                </View>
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
          onSelectCategory={selectCategory}
          onSubmitQuery={submitQuery}
          onRemember={history.remember}
          onOpenFilter={openFilters}
          categoryCounts={categoryCounts}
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
  onSelectCategory: (category: string) => void;
  onSubmitQuery: (query: string) => void;
  onRemember: (query: string) => void;
  onOpenFilter: (group: FilterGroup) => void;
  categoryCounts?: Record<string, number> | null;
};

function SearchResults({
  navigation, query, filters, onClear, onApply, onCriteriaChange, onClosed,
  onScroll, visible, showResults, onSelectCategory, onSubmitQuery, onRemember, onOpenFilter, categoryCounts,
}: ResultsProps) {
  const { selectedCategories, setSelectedCategories, condition, setCondition, price, setPrice, sort, setSort } = filters;

  const {
    data,
    isLoading,
    isPlaceholderData,
    isDebouncing,
    isSuccess,
    isStale,
    isError,
    error: loadError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useSearchListings(query, {
    categories: selectedCategories.length > 0 ? selectedCategories : undefined,
    priceMin: price.min,
    priceMax: price.max,
    condition: condition === "Any" ? undefined : condition,
    sort: sort === "relevance" ? undefined : sort,
  });
  const pendingCriteria = isDebouncing || isPlaceholderData;
  // `mutate` is stable across renders; the object useMutation returns is not.
  const { mutate: toggleSaved } = useToggleSaved();
  // Guests search the same listings; the heart asks them to sign in instead.
  const requireAccount = useAccountGate(navigation);
  const onSave = useCallback(
    (item: Listing) => {
      if (!pendingCriteria && requireAccount("save")) toggleSaved(item);
    },
    [pendingCriteria, requireAccount, toggleSaved],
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
    ...(price.min != null || price.max != null
      ? [{ key: "price", label: priceLabel(price), onRemove: () => setPrice({}) }]
      : []),
    ...(condition !== "Any"
      ? [{ key: "condition", label: condition, onRemove: () => setCondition("Any") }]
      : []),
    ...(sort !== "relevance"
      ? [{ key: "sort", label: SORTS.find(option => option.value === sort)!.label, onRemove: () => setSort("relevance") }]
      : []),
  ];
  const normalizedQuery = query.trim().toLowerCase();
  const compactQuery = normalizedQuery.replace(/[\s-]/g, "");
  const matchingCategories = normalizedQuery
    ? LISTING_CATEGORIES.filter(category => category.toLowerCase().startsWith(normalizedQuery))
    : [];
  const matchingCourses = !pendingCriteria && compactQuery
    ? [...new Set(results.flatMap(item => {
      const code = item.courseCode;
      return code?.toLowerCase().replace(" ", "").includes(compactQuery) ? [code] : [];
    }))].slice(0, 4)
    : [];
  const filterIndicators = [!!selectedCategories.length, price.min != null || price.max != null,
    condition !== "Any", sort !== "relevance"];

  const loadMore = () => {
    // Not while the previous query's results are standing in: the next page
    // would be the next page of the wrong search.
    if (hasNextPage && !isFetchingNextPage && !pendingCriteria) fetchNextPage();
  };

  // Search is offset-paginated (see useSearchListings), so hasNextPage means
  // there's at least one more page beyond what's loaded — say "N+" rather
  // than implying results.length is the exact total match count.
  const itemsLabel = `${results.length}${hasNextPage ? "+" : ""} ${
    results.length === 1 && !hasNextPage ? "item" : "items"}`;

  const atTop = useRef(true);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const refreshResults = async () => {
    if (pendingCriteria) return;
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
    if (visible && !pendingCriteria && atTop.current && isStale && data?.pages.length === 1) void refetch({ cancelRefetch: false });
  }, [visible]);

  // Stable so the memoized ListingCard cells don't re-render on each keystroke.
  const keyExtractor = useCallback((item: Listing | GridSpacer) => item.id, []);
  const openListing = useCallback((item: Listing) => {
    if (pendingCriteria) return;
    onRemember(query);
    navigation.navigate("ListingDetail", { listingId: item.id });
  }, [navigation, onRemember, query, pendingCriteria]);
  const openFreshListing = (item: Listing) => navigation.navigate("ListingDetail", { listingId: item.id });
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

  const ListFooter = isError && !pendingCriteria ? (
    <ErrorState message={errorMessage(loadError)} onRetry={() => refetch()} />
  ) : isFetchingNextPage ? (
    <View style={styles.footerLoading}>
      <ActivityIndicator color={COLORS.primary} />
    </View>
  ) : null;

  return (
    <>
      {showResults && <>
      <View style={styles.filterGroups}>
        {FILTER_GROUPS.map((group, index) => (
          <SearchChip
            key={group}
            label={group}
            icon="chevron-down"
            selected={filterIndicators[index]}
            onPress={() => onOpenFilter(group)}
          />
        ))}
      </View>
      <View style={styles.resultsRow}>
        <Text style={styles.resultsCount} maxFontSizeMultiplier={1.5}>
          {isLoading || pendingCriteria ? "Searching…" :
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
      ) : isError && !pendingCriteria && results.length === 0 ? (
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
          ListHeaderComponent={(matchingCategories.length > 0 || matchingCourses.length > 0 || data?.pages[0]?.fuzzy) ? (
            <View>
              {(matchingCategories.length > 0 || matchingCourses.length > 0) && (
                <View style={styles.suggestions}>
                  {matchingCategories.map(category => (
                    <SearchChip key={category} icon="grid-outline"
                      label={categoryCounts ? `${category} · ${countLabel(categoryCounts[category] ?? 0)}` : category}
                      onPress={() => { onRemember(query); onSelectCategory(category); }} />
                  ))}
                  {matchingCourses.map(code => (
                    <SearchChip key={code} icon="book-outline" label={code} onPress={() => onSubmitQuery(code)} />
                  ))}
                </View>
              )}
              {data?.pages[0]?.fuzzy && !pendingCriteria && <Text style={styles.categoryCount}>Showing close matches</Text>}
            </View>
          ) : null}
          ListEmptyComponent={!pendingCriteria ? (
            <View>
              <EmptyState
                icon="search-outline"
                title="No matching items"
                ctaLabel={filters.hasFilters ? "Clear filters" : query.trim() ? "Clear search" : "Browse categories"}
                onCta={filters.hasFilters ? () => { filters.reset(); onApply(); } : onClear}
              />
              {isSuccess && (query.trim() || filters.hasFilters) ? (
                <SearchAlertAction
                  query={query}
                  filters={{
                    categories: selectedCategories,
                    priceMin: price.min,
                    priceMax: price.max,
                    condition: condition === "Any" ? undefined : condition,
                  }}
                  navigation={navigation}
                />
              ) : null}
              <DiscoveryListings title="New at Western" onOpen={openFreshListing} onSave={onSave} />
            </View>
          ) : null}
          ListFooterComponent={ListFooter}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
        />
      )}

      </>}
      <SearchFilterSheet
        key={filters.sheet}
        filters={filters}
        toggleCategory={toggleCategory}
        onClosed={onClosed}
        onApply={onApply}
        resultLabel={isLoading || pendingCriteria ? "Searching…" : results.length ? `Show ${itemsLabel}` : "Show results"}
      />
    </>
  );
}

function countLabel(count: number) {
  return `${count} ${count === 1 ? "item" : "items"}`;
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
  historyHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  suggestions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  filterGroups: { flexDirection: "row", flexWrap: "wrap", gap: 7, paddingHorizontal: 16 },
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
  categoryTitle: { flexShrink: 1 },
  categoryCount: { color: COLORS.textSecondary, fontSize: SIZES.sm },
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
});
