// Single source of truth for listing categories. Both the Home browse filter
// and the CreateListing picker derive from this, so a category can never be
// browsable-but-not-creatable (or vice versa). An older listing can still have
// a category that is no longer here; the server refuses new ones (0063).
export const LISTING_CATEGORIES = [
  'Textbooks',
  'Furniture',
  'Electronics',
  'Clothing',
  'Sports',
  'Other',
] as const;

export type ListingCategory = (typeof LISTING_CATEGORIES)[number];

// The Home feed adds an "All" sentinel in front of the real categories.
const BROWSE_ALL = 'All' as const;
export const BROWSE_CATEGORIES = [BROWSE_ALL, ...LISTING_CATEGORIES] as const;
