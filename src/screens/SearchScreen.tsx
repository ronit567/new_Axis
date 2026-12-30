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
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import MaskedView from "@react-native-masked-view/masked-view";
import { StatusBar } from "expo-status-bar";
import { COLORS, GRADIENTS, SHADOWS, FONTS, SIZES } from "../constants/theme";
import { RootStackParamList, Listing, ListingCondition } from "../types";
import { useSearchListings } from "../hooks/useListings";
import { useToggleSaved } from "../hooks/useSavedListings";
import { useUnreadNotificationCount } from "../hooks/useNotifications";
import { useCurrentProfile } from "../hooks/useProfile";
import { useAccountGate } from "../hooks/useAccountGate";
import { useAuth } from "../context/AuthContext";

import { listingGridStyles } from "../components/listingGridStyles";
import ListingCard from "../components/ListingCard";
import ListingCardSkeleton from "../components/ListingCardSkeleton";
import ErrorState from "../components/ErrorState";
import EmptyState from "../components/EmptyState";
import PressableScale from "../components/PressableScale";
import GreetingRow, { GREETING_ROW_HEIGHT } from "../components/GreetingRow";
import { haptics } from "../lib/haptics";
import { withGridSpacer, isGridSpacer, GridSpacer } from "../lib/gridSpacer";
import { useGridColumns, SHEET_MAX_WIDTH } from "../lib/layout";
import ScrollHairline from "../components/layout/ScrollHairline";
import { useScrollHairline } from "../hooks/useScrollHairline";

type Props = NativeStackScreenProps<RootStackParamList, "Search">;

const FILTER_CATEGORIES = ["Textbooks", "Electronics", "Furniture", "Tickets"];
const CONDITIONS = ["Like new", "Good", "Fair", "Any"];
// The price slider's upper bound doubles as "no cap" — nothing is listed
// above it, so treating it as a sentinel keeps the filter omitted rather
// than passing a max that happens to include everything anyway.
const PRICE_MAX_CAP = 500;

export default function SearchScreen({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  // Opened from the Home filter button: land with the sheet already up and no
  // keyboard (autoFocus would pop it behind the sheet and fight the slide-up).
  const openedForFilters = route.params?.showFilters ?? false;
  const [query, setQuery] = useState("");
  // Filter sheet is hand-animated (see filterAnim below), so `mounted` keeps
  // the Modal alive through the closing slide-out before it unmounts.
  const [filterMounted, setFilterMounted] = useState(openedForFilters);
  const [sheetHeight, setSheetHeight] = useState(0);
  // Screen opens with no filters applied so it shows every active listing
  // until the user narrows things down.
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [condition, setCondition] = useState("Any");
  const [priceMax, setPriceMax] = useState(PRICE_MAX_CAP);
  const inputRef = useRef<TextInput>(null);

  // Hand-rolled entrance (the route mounts with animation: 'none' after Home
  // has already collapsed its greeting row, so the header is pixel-identical
  // across the switch). Search mounts looking exactly like Home — greeting
  // expanded, full-width bar, no back arrow, no filter button — then a single
  // enterAnim runs everything at once: the greeting collapses up, the bare back
  // arrow grows in on the left and the Filters button grows in on the right (so
  // the bar narrows to make room for both), and the results fade up below.
  const enterAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(enterAnim, {
      toValue: 1,
      duration: 300,
      easing: Easing.out(Easing.cubic),
      // Animates layout height/width, which the native driver can't do.
      useNativeDriver: false,
    }).start();
  }, [enterAnim]);
  // Greeting collapses up (full height → 0) and fades as the entrance runs.
  const greetingHeight = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [GREETING_ROW_HEIGHT, 0] });
  const greetingOpacity = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  // Back arrow (left) and Filters icon (right) mirror each other: same 34px
  // glyph box and 6px gap to the bar, so they sit symmetrically on the purple.
  const backBtnWidth = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 34] });
  const backBtnMargin = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 6] });
  const filterBtnWidth = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 34] });
  const filterBtnMargin = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 6] });
  const contentShift = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });

  // Mirrors Home, so the two screens match through the (animation: 'none')
  // swap. Independent of the layout-driven enterAnim above.
  const { onScroll, hairlineOpacity } = useScrollHairline();

  // Mirror of the entrance, then pop the screen — Home re-expands its
  // greeting on focus, so the whole close reads as one continuous motion.
  const handleClose = () => {
    Keyboard.dismiss();
    Animated.timing(enterAnim, {
      toValue: 0,
      duration: 150,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: false,
    }).start(() => navigation.goBack());
  };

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
  const { isGuest } = useAuth();
  const requireAccount = useAccountGate(navigation);
  const onSave = useCallback(
    (item: Listing) => {
      if (!isPlaceholderData && requireAccount("save")) toggleSaved(item);
    },
    [isPlaceholderData, requireAccount, toggleSaved],
  );
  const { data: unreadNotifications = 0 } = useUnreadNotificationCount();
  // Same profile the Home greeting uses — GreetingRow must render identically
  // on both so the (animation: 'none') Home↔Search swap stays pixel-perfect.
  const { data: profile } = useCurrentProfile();
  const firstName = profile?.name.trim().split(/\s+/)[0] ?? "";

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

  // Lives inside the scroll content (list header / above the skeletons) so it
  // scrolls away and leaves only the purple header pinned.
  const resultsHeader = (
    <View style={styles.resultsRow}>
      <Text style={styles.resultsCount}>
        {isLoading || isPlaceholderData ? "Searching…" : `${resultsCountLabel} results`}
      </Text>
    </View>
  );

  return (
    <View style={styles.safe}>
      <StatusBar style="light" />

      {/* Purple curved header */}
      <LinearGradient
        colors={GRADIENTS.primaryRadiant}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.header, { paddingTop: insets.top + 8 }]}
      >
        {/* Same greeting as Home, collapsing up as the entrance runs — this is
            the "swipe up" half of the transition, now concurrent with the
            buttons growing in below. */}
        <Animated.View
          style={{ height: greetingHeight, opacity: greetingOpacity, overflow: "hidden" }}
          pointerEvents="none"
        >
          <GreetingRow
            avatarUrl={profile?.avatarUrl}
            initials={profile?.initials ?? ""}
            firstName={firstName}
            unreadCount={unreadNotifications}
            onBellPress={() => navigation.navigate("Notifications")}
            // Mirrors Home's guest header so the swap stays invisible; the row
            // is pointerEvents="none" here, so the button is never pressable.
            onSignInPress={isGuest ? () => navigation.navigate("SignIn") : undefined}
          />
        </Animated.View>
        <View style={styles.searchRow}>
          {/* Bare back arrow — the purple header is its container, no chip.
              Still grows in from zero width so the bar narrows into place. */}
          <Animated.View
            style={{ width: backBtnWidth, marginRight: backBtnMargin, overflow: "hidden" }}
          >
            <PressableScale
              style={styles.backBtn}
              onPress={handleClose}
              scaleTo={0.85}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Close search"
            >
              <Ionicons name="arrow-back" size={24} color={COLORS.white} />
            </PressableScale>
          </Animated.View>
          <View style={styles.searchBar}>
            <Ionicons
              name="search-outline"
              size={17}
              color={COLORS.textMuted}
            />
            <TextInput
              ref={inputRef}
              style={styles.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder="Search textbooks, furniture..."
              placeholderTextColor={COLORS.textMuted}
              autoFocus={!openedForFilters}
              returnKeyType="search"
            />
            {query.length > 0 ? (
              <TouchableOpacity
                onPress={() => setQuery("")}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <Ionicons
                  name="close-circle"
                  size={17}
                  color={COLORS.textMuted}
                />
              </TouchableOpacity>
            ) : null}
          </View>
          {/* Bare Filters icon, top-right — no container, matches the back
              arrow. Grows in with the entrance. */}
          <Animated.View
            style={{ width: filterBtnWidth, marginLeft: filterBtnMargin, overflow: "hidden" }}
          >
            <PressableScale
              style={styles.filterBtn}
              onPress={openFilters}
              scaleTo={0.85}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Filters"
            >
              <Ionicons name="options-outline" size={22} color={COLORS.white} />
            </PressableScale>
          </Animated.View>
        </View>

        {/* Applied filters extend below the bar as one swipeable row of
            removable pills, so the header stays a single line no matter how
            many are applied. An alpha mask fades the chips themselves out at
            each edge (works over the diagonal gradient, unlike a solid-color
            overlay), so overflow reads as "more to scroll" instead of a hard
            clip. Absent until something is applied. */}
        {activeFilters.length > 0 ? (
          <MaskedView
            style={styles.appliedWrap}
            maskElement={
              // Pixel-sized mask segments (not gradient fractions) so the
              // visible window lines up with the 20px header inset on any
              // screen width: fully hidden inside the inset, a short feather,
              // then fully visible between the back arrow and filter icon.
              <View style={styles.appliedMask}>
                <View style={{ width: 20 }} />
                <LinearGradient
                  colors={["transparent", "#fff"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ width: 14 }}
                />
                <View style={{ flex: 1, backgroundColor: "#fff" }} />
                <LinearGradient
                  colors={["#fff", "transparent"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ width: 14 }}
                />
                <View style={{ width: 20 }} />
              </View>
            }
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={styles.appliedScroll}
              contentContainerStyle={styles.appliedRow}
            >
              {activeFilters.map((f) => (
                <PressableScale
                  key={f.key}
                  style={styles.appliedChip}
                  onPress={() => {
                    haptics.tap();
                    f.onRemove();
                  }}
                  scaleTo={0.94}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${f.label} filter`}
                >
                  <Text style={styles.appliedChipText}>{f.label}</Text>
                  <View style={styles.appliedChipRemove}>
                    <Ionicons name="close" size={12} color={COLORS.primary} />
                  </View>
                </PressableScale>
              ))}
            </ScrollView>
          </MaskedView>
        ) : null}

        <ScrollHairline opacity={hairlineOpacity} />
      </LinearGradient>

      {/* Everything below the header fades up as one block — the "results
          morph in" half of the hand-rolled transition. */}
      <Animated.View
        style={{ flex: 1, opacity: enterAnim, transform: [{ translateY: contentShift }] }}
      >
      {/* Results Grid: loading skeleton / error / list. The results count is
          part of the scroll content (see resultsHeader), not a pinned row, so
          only the purple header stays put when scrolling. */}
      {isLoading ? (
        <View style={styles.listContent}>
          {resultsHeader}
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
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={resultsHeader}
          ListEmptyComponent={
            <EmptyState
              icon="search-outline"
              title="No results found. Try a different search."
              ctaLabel="Clear search"
              onCta={() => setQuery('')}
            />
          }
          ListFooterComponent={ListFooter}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
        />
      )}
      </Animated.View>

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
                  setSelectedCategories([]);
                  setCondition("Any");
                  setPriceMax(PRICE_MAX_CAP);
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
                {FILTER_CATEGORIES.map((cat) => {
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
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: "#F5F5FA",
  },
  header: {
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    borderCurve: 'continuous',
    // Matches HomeScreen's header inset exactly — the two screens swap with
    // animation: 'none', so any offset here shows up as a visible jump. The
    // horizontal inset lives on the rows (greeting/search), not here, so the
    // greeting's own padding isn't doubled up.
    paddingBottom: 18,
    ...SHADOWS.floating,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    // No `gap`: the back arrow's spacing is animated (it grows from 0), so
    // a static gap would misalign the search bar at the start of the motion.
  },
  searchBar: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.white,
    borderRadius: 24,
    borderCurve: 'continuous',
    paddingHorizontal: 16,
    height: 48,
    gap: 8,
    // Match HomeScreen's search bar exactly (SHADOWS.card) so the visually
    // continuous bar stays seamless across the animation: 'none' swap.
    ...SHADOWS.card,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: COLORS.text,
  },
  backBtn: {
    // No container — bare arrow on the purple. Sized to align with the 48px
    // bar; the animated wrapper clips it to width as it grows in.
    width: 34,
    height: 48,
    alignItems: "flex-start",
    justifyContent: "center",
  },
  filterBtn: {
    // No container — bare icon on the purple, mirroring the back arrow (same
    // box, aligned to the right edge so the two sit symmetrically).
    width: 34,
    height: 48,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  appliedWrap: {
    marginTop: 12,
  },
  appliedMask: {
    flex: 1,
    flexDirection: "row",
  },
  appliedScroll: {
    // flexGrow: 0 keeps the horizontal scroller from expanding to fill the
    // header; it hugs its single row of chips.
    flexGrow: 0,
  },
  appliedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    // Inset (20) + feather (14): chips at rest sit fully inside the visible
    // window, and the first/last chip clear the fade at either scroll end.
    paddingHorizontal: 34,
  },
  appliedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    height: 30,
    // Less right padding — the X sits in its own tinted disc there.
    paddingLeft: 13,
    paddingRight: 6,
    borderRadius: 999,
    backgroundColor: COLORS.white,
  },
  appliedChipText: {
    fontSize: 12.5,
    fontFamily: FONTS.semibold,
    color: COLORS.primary,
  },
  appliedChipRemove: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.primaryTint,
  },
  resultsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    // No paddingHorizontal: this now lives inside the list content container,
    // which already insets by 20.
    marginTop: 16,
    marginBottom: 12,
  },
  resultsCount: {
    fontSize: 15,
    fontFamily: FONTS.semibold,
    color: COLORS.text,
    fontVariant: ["tabular-nums"],
  },
  listContent: {
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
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
    flexDirection: "row",
    gap: 10,
    marginBottom: 24,
  },
  conditionBtn: {
    flex: 1,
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
    height: SIZES.buttonHeight,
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
