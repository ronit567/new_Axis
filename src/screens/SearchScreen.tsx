import { errorMessage } from '../lib/errors';
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Modal,
  ScrollView,
  ActivityIndicator,
  Animated,
  Easing,
  Keyboard,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NavigationProp } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import { COLORS, GRADIENTS, SHADOWS, FONTS, SIZES } from "../constants/theme";
import { RootStackParamList, Listing, ListingCondition } from "../types";
import { useSearchListings } from "../hooks/useListings";
import { useToggleSaved } from "../hooks/useSavedListings";
import { useAccountGate } from "../hooks/useAccountGate";

import { listingGridStyles } from "../components/listingGridStyles";
import ListingCard from "../components/ListingCard";
import ListingCardSkeleton from "../components/ListingCardSkeleton";
import ErrorState from "../components/ErrorState";
import EmptyState from "../components/EmptyState";
import PressableScale from "../components/PressableScale";
import { haptics } from "../lib/haptics";
import { withGridSpacer, isGridSpacer, GridSpacer } from "../lib/gridSpacer";
import { useGridColumns, SHEET_MAX_WIDTH } from "../lib/layout";

import { FLOATING_TAB_BAR_CLEARANCE } from "../components/BottomTabBar";
import { LISTING_CATEGORIES } from "../constants/categories";
import { CATEGORY_ICONS } from "../constants/categoryIcons";

type Props = { navigation: NavigationProp<RootStackParamList> };

const CONDITIONS = ["Like new", "Good", "Fair", "Any"];
// The price slider's upper bound doubles as "no cap" — nothing is listed
// above it, so treating it as a sentinel keeps the filter omitted rather
// than passing a max that happens to include everything anyway.
const PRICE_MAX_CAP = 500;

function useFilters() {
  const [filterMounted, setFilterMounted] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [condition, setCondition] = useState("Any");
  const [priceMax, setPriceMax] = useState(PRICE_MAX_CAP);
  const reset = () => {
    setSelectedCategories([]);
    setCondition("Any");
    setPriceMax(PRICE_MAX_CAP);
  };
  return {
    filterMounted, setFilterMounted, selectedCategories, setSelectedCategories,
    condition, setCondition, priceMax, setPriceMax, reset,
  };
}

export default function SearchScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const filters = useFilters();
  const browsing = !query.trim() && !filters.filterMounted && !filters.selectedCategories.length
    && filters.condition === "Any" && filters.priceMax === PRICE_MAX_CAP;

  return (
    <View style={styles.safe}>
      <StatusBar style="light" />
      <LinearGradient
        colors={GRADIENTS.primaryRadiant}
        start={{ x: 0.4, y: 0 }}
        end={{ x: 0.6, y: 1 }}
        style={[styles.header, { paddingTop: insets.top + 8 }]}
      >
        <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.2}>Search</Text>
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={21} color="#6C6C74" />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Search items"
            accessibilityLabel="Search items"
            placeholderTextColor="#6C6C74"
            returnKeyType="search"
            maxFontSizeMultiplier={1.4}
          />
          {query.length > 0 && (
            <TouchableOpacity
              onPress={() => setQuery("")}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              style={styles.clear}
            >
              <Ionicons name="close-circle" size={20} color="#6C6C74" />
            </TouchableOpacity>
          )}
        </View>
      </LinearGradient>
      {browsing ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={styles.listContent}
        >
          <Text style={styles.browse} accessibilityRole="header">Browse</Text>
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
              <Ionicons name={CATEGORY_ICONS[category]} size={21} color="#6C6C74" />
              <Text style={styles.categoryName}>{category}</Text>
            </PressableScale>
          ))}
        </ScrollView>
      ) : (
        <SearchResults
          navigation={navigation}
          query={query}
          filters={filters}
          onClear={() => {
            filters.reset();
            setQuery("");
          }}
        />
      )}
    </View>
  );
}

type ResultsProps = Props & {
  query: string;
  filters: ReturnType<typeof useFilters>;
  onClear: () => void;
};

function SearchResults({ navigation, query, filters, onClear }: ResultsProps) {
  const insets = useSafeAreaInsets();
  const [sheetHeight, setSheetHeight] = useState(0);
  const {
    filterMounted, setFilterMounted, selectedCategories, setSelectedCategories,
    condition, setCondition, priceMax, setPriceMax,
  } = filters;

  // Filter sheet: fade the dim overlay in and slide the sheet up from its own
  // height. The old `Modal animationType="slide"` dragged the dark blur up
  // with the sheet, which looked heavy — this animates only what should move.
  const filterAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!filterMounted) return;
    Animated.timing(filterAnim, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [filterMounted, filterAnim]);

  const openFilters = () => {
    Keyboard.dismiss();
    haptics.tap();
    setFilterMounted(true);
  };

  const closeFilters = () => {
    Animated.timing(filterAnim, {
      toValue: 0,
      duration: 180,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setFilterMounted(false);
    });
  };

  const sheetTranslate = filterAnim.interpolate({
    inputRange: [0, 1],
    // Fall back to a full-ish offset until the sheet reports its height.
    outputRange: [sheetHeight || 600, 0],
  });

  const {
    data,
    isLoading,
    isPlaceholderData,
    isError,
    error: loadError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useSearchListings(query, {
    categories: selectedCategories.length > 0 ? selectedCategories : undefined,
    priceMax: priceMax < PRICE_MAX_CAP ? priceMax : undefined,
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
    ...(priceMax < PRICE_MAX_CAP
      ? [{ key: "price", label: `≤ $${priceMax}`, onRemove: () => setPriceMax(PRICE_MAX_CAP) }]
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
  const resultsCountLabel = hasNextPage ? `${results.length}+` : `${results.length}`;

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
      <View style={styles.resultsRow}>
        <Text style={styles.resultsCount} maxFontSizeMultiplier={1.5}>
          {isLoading || isPlaceholderData ? "Searching…" :
            `${resultsCountLabel} ${resultsCountLabel === "1" ? "item" : "items"}`}
        </Text>
        <PressableScale
          style={styles.filterBtn}
          onPress={openFilters}
          accessibilityRole="button"
          accessibilityLabel="Filters"
        >
          <Ionicons name="options-outline" size={21} color={COLORS.primary} />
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

      {/* Filter Bottom Sheet */}
      <Modal
        visible={filterMounted}
        transparent
        animationType="none"
        onRequestClose={closeFilters}
      >
        <View style={styles.modalOverlay}>
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: filterAnim }]}>
            <TouchableOpacity
              style={styles.overlayBg}
              activeOpacity={1}
              onPress={closeFilters}
              accessible={false}
            />
          </Animated.View>
          <Animated.View
            onLayout={(e) => setSheetHeight(e.nativeEvent.layout.height)}
            style={[
              styles.filterSheet,
              { paddingBottom: Math.max(insets.bottom, 20) },
              { transform: [{ translateY: sheetTranslate }] },
            ]}
          >
            <View style={styles.grabber} />

            {/* Sheet Header */}
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Filters</Text>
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
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {/* Category */}
              <Text style={styles.filterLabel}>Category</Text>
              <View style={styles.chipWrap}>
                {LISTING_CATEGORIES.map((cat) => {
                  const selected = selectedCategories.includes(cat);
                  return (
                    <PressableScale
                      key={cat}
                      style={[
                        styles.filterChip,
                        selected ? styles.filterChipActive : null,
                      ]}
                      onPress={() => {
                        haptics.tap();
                        toggleCategory(cat);
                      }}
                      scaleTo={0.94}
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

              {/* Price Range — the track is display-only (not draggable); the
                  fill/thumb mirror the +/− buttons' value so the visual can't
                  drift from the real filter. */}
              <Text style={styles.filterLabel}>Price</Text>
              <View style={styles.priceRow}>
                <Text style={styles.priceLabel}>$0</Text>
                <Text style={styles.priceLabel}>${priceMax}</Text>
              </View>
              <View style={styles.sliderTrack}>
                <View
                  style={[
                    styles.sliderFill,
                    { width: `${(priceMax / PRICE_MAX_CAP) * 100}%` },
                  ]}
                />
                <View
                  style={[
                    styles.sliderThumb,
                    { left: `${(priceMax / PRICE_MAX_CAP) * 100}%` },
                  ]}
                />
              </View>
              <View style={styles.priceAdjustRow}>
                <PressableScale
                  style={styles.priceBtn}
                  onPress={() => {
                    haptics.tap();
                    setPriceMax((m) => Math.max(10, m - 10));
                  }}
                  scaleTo={0.9}
                  accessibilityRole="button"
                  accessibilityLabel="Decrease maximum price"
                >
                  <Text style={styles.priceBtnText}>−</Text>
                </PressableScale>
                <Text style={styles.priceDisplay}>${priceMax}</Text>
                <PressableScale
                  style={styles.priceBtn}
                  onPress={() => {
                    haptics.tap();
                    setPriceMax((m) => Math.min(PRICE_MAX_CAP, m + 10));
                  }}
                  scaleTo={0.9}
                  accessibilityRole="button"
                  accessibilityLabel="Increase maximum price"
                >
                  <Text style={styles.priceBtnText}>+</Text>
                </PressableScale>
              </View>

              {/* Condition */}
              <Text style={styles.filterLabel}>Condition</Text>
              <View style={styles.conditionRow}>
                {CONDITIONS.map((c) => {
                  const selected = condition === c;
                  return (
                    <PressableScale
                      key={c}
                      style={[
                        styles.conditionBtn,
                        selected ? styles.conditionBtnActive : null,
                      ]}
                      onPress={() => {
                        haptics.tap();
                        setCondition(c);
                      }}
                      scaleTo={0.96}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text
                        style={[
                          styles.conditionText,
                          selected ? styles.conditionTextActive : null,
                        ]}
                      >
                        {c}
                      </Text>
                    </PressableScale>
                  );
                })}
              </View>
            </ScrollView>

            {/* CTA */}
            <PressableScale
              style={styles.showResultsBtn}
              onPress={() => {
                haptics.impact();
                closeFilters();
              }}
              scaleTo={0.97}
              accessibilityRole="button"
            >
              <Text style={styles.showResultsText}>
                Show {resultsCountLabel} results
              </Text>
            </PressableScale>
          </Animated.View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.white },
  header: {
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    paddingHorizontal: 20,
    paddingBottom: 22,
  },
  title: {
    fontSize: 27, lineHeight: 32, letterSpacing: -0.54,
    fontFamily: FONTS.bold, color: COLORS.white, marginBottom: 12,
  },
  searchBar: {
    flexDirection: "row", alignItems: "center", backgroundColor: COLORS.white,
    borderRadius: 25, paddingLeft: 18, paddingRight: 6, height: 50, gap: 9,
  },
  searchInput: { flex: 1, fontSize: 17, color: "#121214", paddingVertical: 0 },
  clear: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  browse: {
    marginTop: 20, marginBottom: 6, fontSize: 21, lineHeight: 26,
    fontFamily: FONTS.bold, color: "#121214", letterSpacing: -0.42,
  },
  category: { flexDirection: "row", alignItems: "center", gap: 13, minHeight: 44, paddingVertical: 10 },
  categoryName: { flex: 1, fontSize: 16, lineHeight: 20, color: "#121214" },
  resultsRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    paddingLeft: 20, paddingRight: 9, marginVertical: 5,
  },
  resultsCount: { fontSize: 17, fontFamily: FONTS.bold, color: "#121214" },
  filterBtn: { height: 44, width: 44, alignItems: "center", justifyContent: "center" },
  appliedScroll: { flexGrow: 0 },
  appliedRow: { alignItems: "center", gap: 8, paddingHorizontal: 20, paddingBottom: 12 },
  appliedChip: {
    flexDirection: "row", alignItems: "center", gap: 5, minHeight: 34,
    paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, backgroundColor: COLORS.primaryTint,
  },
  appliedChipText: { fontSize: 12.5, fontFamily: FONTS.semibold, color: COLORS.primary },
  listContent: { paddingHorizontal: 20, paddingBottom: FLOATING_TAB_BAR_CLEARANCE },
  row: listingGridStyles.row,
  card: {
    flex: 1,
  },
  footerLoading: {
    paddingVertical: 20,
    alignItems: "center",
  },
  modalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  overlayBg: {
    ...StyleSheet.absoluteFill,
    backgroundColor: COLORS.overlay,
  },
  filterSheet: {
    // A Modal renders at the window level, outside Screen's reading column, so
    // the sheet caps and centres itself or it spans a whole iPad
    // (src/lib/layout.ts). A phone is narrower than the cap and unchanged.
    width: '100%',
    maxWidth: SHEET_MAX_WIDTH,
    alignSelf: 'center',
    backgroundColor: COLORS.white,
    borderTopLeftRadius: SIZES.borderRadiusXl,
    borderTopRightRadius: SIZES.borderRadiusXl,
    borderCurve: 'continuous',
    paddingHorizontal: 24,
    paddingTop: 12,
    maxHeight: "80%",
    ...SHADOWS.floating,
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: COLORS.inputBorder,
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 20,
  },
  sheetTitle: {
    fontSize: 20,
    fontFamily: FONTS.bold,
    color: COLORS.text,
  },
  resetText: {
    fontSize: 14,
    color: COLORS.primary,
    fontWeight: "500",
  },
  filterLabel: {
    fontSize: 14,
    fontFamily: FONTS.semibold,
    color: COLORS.text,
    marginBottom: 10,
    marginTop: 4,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 20,
  },
  filterChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: SIZES.borderRadiusLg,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.white,
  },
  filterChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  filterChipText: {
    fontSize: 13,
    color: COLORS.text,
    fontWeight: "500",
  },
  filterChipTextActive: {
    color: COLORS.white,
    fontWeight: "600",
  },
  priceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  priceLabel: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontVariant: ["tabular-nums"],
  },
  sliderTrack: {
    height: 4,
    backgroundColor: COLORS.inputBorder,
    borderRadius: 2,
    marginBottom: 8,
    position: "relative",
    justifyContent: "center",
  },
  sliderFill: {
    position: "absolute",
    left: 0,
    height: 4,
    backgroundColor: COLORS.primary,
    borderRadius: 2,
  },
  sliderThumb: {
    position: "absolute",
    // Centered on the end of the fill (left % is set inline from priceMax).
    marginLeft: -9,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: COLORS.primary,
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 3,
    marginTop: -7,
  },
  priceAdjustRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    marginBottom: 20,
  },
  priceBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  priceBtnText: {
    fontSize: 18,
    color: COLORS.text,
    lineHeight: 22,
  },
  priceDisplay: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.text,
    minWidth: 60,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  conditionRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    gap: 10,
    marginBottom: 24,
  },
  conditionBtn: {
    flexGrow: 1,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderRadius: SIZES.borderRadius,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    alignItems: "center",
    backgroundColor: COLORS.white,
  },
  conditionBtnActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  conditionText: {
    fontSize: 13,
    color: COLORS.text,
    fontWeight: "500",
  },
  conditionTextActive: {
    color: COLORS.white,
    fontWeight: "600",
  },
  showResultsBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: SIZES.borderRadius,
    borderCurve: 'continuous',
    minHeight: SIZES.buttonHeight,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
    ...SHADOWS.brand,
  },
  showResultsText: {
    color: COLORS.white,
    fontSize: 16,
    fontFamily: FONTS.semibold,
  },
});
