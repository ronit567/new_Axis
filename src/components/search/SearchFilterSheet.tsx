import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LISTING_CATEGORIES } from '../../constants/categories';
import { COLORS, FONTS, SIZES } from '../../constants/theme';
import { formatAmount, parsePrice } from '../../lib/formatPrice';
import { haptics } from '../../lib/haptics';
import type { ListingSort } from '../../repositories/ListingRepository';
import type { ListingCondition } from '../../types';
import BottomSheet from '../layout/BottomSheet';
import PressableScale from '../PressableScale';

const CONDITIONS = ["Any", "Like new", "Good", "Fair"] as const;
export const SORTS: { value: ListingSort; label: string }[] = [
  { value: "relevance", label: "Relevance" },
  { value: "newest", label: "Newest" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
];
export const FILTER_GROUPS = ["Category", "Price", "Condition", "Sort"] as const;
export type FilterGroup = (typeof FILTER_GROUPS)[number] | "Filters";

type PriceRange = { min?: number; max?: number };
const PRICE_CHOICES: { label: string; min?: number; max?: number }[] = [
  { label: "Any price" }, { label: "Free", max: 0 },
  { label: "Up to $25", max: 25 }, { label: "Up to $50", max: 50 }, { label: "Up to $100", max: 100 },
];
export function useFilters(openOnMount: boolean) {
  const [sheet, setSheet] = useState<FilterGroup>(openOnMount ? "Filters" : "Category");
  const [filterMounted, setFilterMounted] = useState(openOnMount);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [condition, setCondition] = useState<ListingCondition | "Any">("Any");
  const [price, setPrice] = useState<PriceRange>({});
  const [sort, setSort] = useState<ListingSort>("relevance");
  const hasFilters = !!selectedCategories.length || condition !== "Any" || price.min != null || price.max != null;
  const reset = () => {
    setSelectedCategories([]);
    setCondition("Any");
    setPrice({});
    setSort("relevance");
  };
  return {
    sheet, setSheet, filterMounted, setFilterMounted, selectedCategories, setSelectedCategories,
    condition, setCondition, price, setPrice, sort, setSort, hasFilters, reset,
  };
}

export function priceLabel({ min, max }: PriceRange) {
  if (max === 0) return "Free";
  if (min == null) return max == null ? "Any price" : `Up to ${formatAmount(max)}`;
  if (max == null) return `From ${formatAmount(min)}`;
  return `${formatAmount(min)}–${formatAmount(max)}`;
}

type ChipProps = {
  label: string;
  selected?: boolean;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  onPress: () => void;
};

export function SearchChip({ label, icon, selected = false, onPress }: ChipProps) {
  return (
    <PressableScale
      style={[styles.filterChip, selected && styles.filterChipActive]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
    >
      <Text style={[styles.filterChipText, selected && styles.filterChipTextActive]}>{label}</Text>
      {icon && <Ionicons name={icon} size={15} color={selected ? COLORS.white : COLORS.primary} />}
    </PressableScale>
  );
}

type FilterSheetProps = {
  filters: ReturnType<typeof useFilters>;
  toggleCategory: (category: string) => void;
  onClosed: () => void;
  onApply: () => void;
  resultLabel: string;
};

export default function SearchFilterSheet({ filters, toggleCategory, onClosed, onApply, resultLabel }: FilterSheetProps) {
  const { sheet, filterMounted, setFilterMounted, selectedCategories, condition, setCondition, price, setPrice, sort, setSort } = filters;
  const [minInput, setMinInput] = useState("");
  const [maxInput, setMaxInput] = useState("");
  useEffect(() => {
    if (filterMounted) {
      setMinInput(price.min?.toString() ?? "");
      setMaxInput(price.max?.toString() ?? "");
    }
  }, [filterMounted, sheet]);
  const min = minInput.trim() ? parsePrice(minInput) : undefined;
  const max = maxInput.trim() ? parsePrice(maxInput) : undefined;
  const invalidPrice = min === null || max === null || (min != null && max != null && min > max);
  const priceChanged = price.min !== min || price.max !== max;
  const show = (group: FilterGroup) => sheet === "Filters" || sheet === group;

  return (
    <BottomSheet
      visible={filterMounted}
      onClosed={onClosed}
      title={sheet}
      onClose={() => setFilterMounted(false)}
      action={sheet === "Filters" ? (
        <TouchableOpacity
          onPress={() => {
            haptics.tap();
            filters.reset();
            setMinInput("");
            setMaxInput("");
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Reset filters"
        >
          <Text style={styles.resetText}>Reset</Text>
        </TouchableOpacity>
      ) : undefined}
      footer={
        <PressableScale
          style={[styles.showResultsBtn, invalidPrice && styles.disabled]}
          disabled={invalidPrice}
          onPress={() => {
            if (show("Price") && !invalidPrice && priceChanged) setPrice({ min: min ?? undefined, max: max ?? undefined });
            haptics.impact();
            onApply();
            setFilterMounted(false);
          }}
          scaleTo={0.97}
          accessibilityRole="button"
          accessibilityState={{ disabled: invalidPrice }}
        >
          <Text style={styles.showResultsText}>{show("Price") && priceChanged ? "Apply filters" : resultLabel}</Text>
        </PressableScale>
      }
    >
      {show("Category") && (
        <View>
          {sheet === "Filters" && <Text style={styles.filterLabel}>Category</Text>}
          <View style={styles.chipWrap}>
            {LISTING_CATEGORIES.map(category => (
              <SearchChip key={category} label={category} selected={selectedCategories.includes(category)}
                onPress={() => { haptics.tap(); toggleCategory(category); }} />
            ))}
          </View>
        </View>
      )}
      {show("Price") && (
        <View style={styles.price}>
          {sheet === "Filters" && <Text style={styles.filterLabel}>Price</Text>}
          <View style={styles.suggestions}>
            {PRICE_CHOICES.map(choice => (
              <SearchChip key={choice.label} label={choice.label} selected={choice.min === min && choice.max === max}
                onPress={() => {
                  haptics.tap();
                  setMinInput(choice.min?.toString() ?? "");
                  setMaxInput(choice.max?.toString() ?? "");
                }} />
            ))}
          </View>
          <View style={styles.priceInputs}>
            <View style={styles.priceInputGroup}>
              <Text style={styles.filterLabel}>Minimum ($)</Text>
              <TextInput style={styles.priceInput} keyboardType="decimal-pad" maxLength={12}
                accessibilityLabel="Minimum price" placeholder="No minimum" placeholderTextColor={COLORS.textSecondary}
                value={minInput} onChangeText={setMinInput} />
            </View>
            <View style={styles.priceInputGroup}>
              <Text style={styles.filterLabel}>Maximum ($)</Text>
              <TextInput style={styles.priceInput} keyboardType="decimal-pad" maxLength={12}
                accessibilityLabel="Maximum price" placeholder="No maximum" placeholderTextColor={COLORS.textSecondary}
                value={maxInput} onChangeText={setMaxInput} />
            </View>
          </View>
          {invalidPrice && (
            <Text style={styles.categoryCount}>
              {min === null || max === null ? "Enter an amount between $0 and $100,000." : "Maximum must be at least the minimum."}
            </Text>
          )}
        </View>
      )}
      {show("Condition") && (
        <View>
          {sheet === "Filters" && <Text style={styles.filterLabel}>Condition</Text>}
          <View style={styles.chipWrap}>
            {CONDITIONS.map(option => (
              <SearchChip key={option} label={option} selected={condition === option} onPress={() => {
                haptics.tap();
                setCondition(option);
              }} />
            ))}
          </View>
        </View>
      )}
      {show("Sort") && (
        <View>
          {sheet === "Filters" && <Text style={styles.filterLabel}>Sort</Text>}
          <View style={styles.chipWrap}>
            {SORTS.map(option => (
              <SearchChip key={option.value} label={option.label} selected={sort === option.value} onPress={() => {
                haptics.tap();
                setSort(option.value);
              }} />
            ))}
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  categoryCount: { color: COLORS.textSecondary, fontSize: SIZES.sm },
  suggestions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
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
    minHeight: 40, flexDirection: "row", alignItems: "center", gap: 5,
    justifyContent: "center", paddingHorizontal: 12, paddingVertical: 8, maxWidth: "100%",
    borderRadius: 12, borderCurve: "continuous", backgroundColor: COLORS.surfaceAlt,
  },
  filterChipActive: { backgroundColor: COLORS.primary },
  filterChipText: { fontSize: SIZES.md, lineHeight: 18, color: COLORS.text },
  filterChipTextActive: { color: COLORS.white, fontWeight: "600" },
  price: { marginBottom: 18 },
  priceInputs: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 8 },
  priceInputGroup: { flexGrow: 1, flexBasis: 120 },
  priceInput: {
    backgroundColor: COLORS.surfaceAlt, borderRadius: 12, minHeight: 44,
    paddingHorizontal: 12, fontSize: SIZES.base, color: COLORS.text,
  },
  disabled: { opacity: 0.5 },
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
