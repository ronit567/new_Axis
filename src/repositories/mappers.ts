// The keystone mapping layer (AX-110): DB rows -> domain types.
//
// This is the ONE place the mismatch between the app's domain types and the
// database rows is reconciled — seller joins, `created_at` -> "3d ago", the saved-listings join,
// and image/color placeholders. Repositories call these; screens never map.
// Keep all mapping logic here so no screen reinvents it.

import type {
  BlockedUser,
  Contact,
  Conversation,
  Listing,
  Message,
  MyListing,
  Notification,
  NotificationType,
  Seller,
  SellerProfile,
} from '../types';
import type {
  BlockedUserRow,
  ListingRow,
  MessageRow,
  NotificationRow,
  ProfileRow,
} from '../types/database';
import { timeAgo } from '../lib/timeAgo';

// --- Deterministic placeholder palettes -------------------------------------
// These reproduce the pastel card backgrounds and avatar colors from the mock so
// skeletons/placeholders look identical after migrating to live data. Real
// images (AX-402) render on top of these fallbacks; avatar uploads (AX-403)
// will do the same.
const IMAGE_COLORS = ['#E8E0F5', '#E4ECF8', '#EBE4F8', '#F0E8F8', '#E8ECF0', '#EDE8F8'] as const;
const AVATAR_COLORS = ['#5C2D91', '#7B4BB0', '#8E5DC4', '#6B3AA0', '#4C2478'] as const;

// dotColor is an "online" presence indicator, but there is no realtime presence
// system yet. Rather than imply everyone is online (green), default to a neutral
// muted grey meaning "presence unknown". Swap when presence lands.
const DEFAULT_DOT_COLOR = '#9E9EAE';

// Fallbacks for NOT-NULL-in-the-UI fields that are nullable in the DB.
// (`year` has no fallback: null is meaningful — it's a grad student — so the
// mappers surface it as the 'Grad' sentinel rather than fabricating a year.)
const DEFAULT_CATEGORY = 'Other';
const DEFAULT_CONDITION = 'N/A';

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

// Stable index from a string seed (id). Sum-of-char-codes % length so the same id
// always maps to the same palette entry — skeletons stay visually consistent.
function hashToIndex(seed: string, length: number): number {
  if (length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) sum += seed.charCodeAt(i);
  return sum % length;
}

function pickImageColor(id: string): string {
  return IMAGE_COLORS[hashToIndex(id, IMAGE_COLORS.length)];
}

function pickAvatarColor(id: string): string {
  return AVATAR_COLORS[hashToIndex(id, AVATAR_COLORS.length)];
}

// "AK" from "Aria K.", "L" from "Liam". Used when the DB `initials` is null,
// and by SetupProfileScreen for a live avatar preview before the row exists.
export function deriveInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  return parts
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

// created_at (ISO) -> "Sep 2024". UTC so the label is timezone-deterministic.
function formatJoinedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

// Lightweight nested seller used inside a Listing.
export function toSeller(row: ProfileRow): Seller {
  return {
    id: row.id,
    name: row.name,
    // null year => grad student; surface the 'Grad' sentinel, don't coerce to 1.
    year: row.year ?? 'Grad',
    location: row.location ?? '',
    program: row.program ?? '',
    dotColor: DEFAULT_DOT_COLOR,
    avatarUrl: row.avatar_url,
  };
}

// What a signed-out guest may read from a listing (0053): every column except
// seller_id, which anon has no grant on — so a guest read must name its columns,
// since `select('*')` would ask for seller_id and fail. Keep in step with the
// GRANTs in 0053_guest_browse.sql and 0062_edits_without_review.sql.
export type GuestListingRow = Omit<ListingRow, 'seller_id'>;
export const GUEST_LISTING_COLUMNS =
  'id, title, description, price, is_free, is_trade, condition, category, pickup, image_urls, thumb_urls, status, views, created_at, edited_at';

// `seller` is null only for a guest read, which has no access to profiles.
export function toListing(
  row: GuestListingRow,
  seller: ProfileRow | null,
  isSaved: boolean,
): Listing {
  return {
    id: row.id,
    title: row.title,
    price: row.price,
    condition: row.condition ?? DEFAULT_CONDITION,
    category: row.category ?? DEFAULT_CATEGORY,
    seller: seller ? toSeller(seller) : null,
    saved: isSaved,
    // imageColor is always a deterministic placeholder color, rendered as the
    // loading/empty fallback behind imageUrls (AX-402). Empty image_urls =>
    // this is all the card shows, so it must stay stable per id.
    imageColor: pickImageColor(row.id),
    imageUrls: row.image_urls,
    // Positional fallback to the detail image (0023): pre-thumb rows, and
    // photo edits stored without thumbs, render full-res rather than breaking
    // or mispairing.
    thumbUrls: row.image_urls.map((url, i) => row.thumb_urls[i] ?? url),
    // No `badge` column exists in the schema yet (the mock's "Price ↓" was
    // fabricated). Always null until a badge/price-history feature is designed.
    badge: null,
    description: row.description ?? '',
    ...(row.course_code !== undefined ? { courseCode: row.category === 'Textbooks' ? row.course_code : null } : {}),
    views: row.views,
    postedAgo: timeAgo(row.created_at),
    isEdited: !!row.edited_at,
    pickup: row.pickup ?? '',
    isFree: row.is_free,
    isTrade: row.is_trade,
    status: row.status === 'sold' ? 'sold' : 'active',
  };
}

// ManageListingsScreen's own-listings view. `saves` is aggregated by the
// caller (a count across saved_listings, same batch-join shape as toListing's
// isSaved) rather than read off the row, since it isn't a column.
export function toMyListing(row: ListingRow, saves: number): MyListing {
  return {
    id: row.id,
    title: row.title,
    price: row.price,
    status: row.status === 'sold' ? 'sold' : 'active',
    category: row.category ?? DEFAULT_CATEGORY,
    views: row.views,
    saves,
    postedAgo: timeAgo(row.created_at),
    imageColor: pickImageColor(row.id),
    imageUrls: row.image_urls,
    thumbUrls: row.image_urls.map((url, i) => row.thumb_urls[i] ?? url),
    // No separate "sale price" column — a sold listing keeps its list price.
    soldFor: row.status === 'sold' ? row.price : undefined,
    isFree: row.is_free,
    isTrade: row.is_trade,
  };
}

type SellerStats = { listings: number; sold: number; replyTime: string };

// `stats` (including replyTime) is supplied by the repository, not read off the
// row here — it aggregates other tables (listing counts) plus the profile's
// reply_time. Keeping the aggregation in the caller keeps this mapper pure and
// stops "stats" logic from being split across two places.
export function toSellerProfile(row: ProfileRow, stats: SellerStats): SellerProfile {
  return {
    id: row.id,
    name: row.name,
    initials: row.initials ?? deriveInitials(row.name),
    program: row.program ?? '',
    location: row.location ?? '',
    bio: row.bio ?? '',
    joinedDate: formatJoinedDate(row.created_at),
    // null year => grad student; surface the 'Grad' sentinel, don't coerce to 1.
    year: row.year ?? 'Grad',
    verified: row.verified,
    stats,
    avatarColor: row.avatar_color ?? pickAvatarColor(row.id),
    avatarUrl: row.avatar_url,
  };
}

// --- Messaging (AX-113) ------------------------------------------------------

export function toMessage(row: MessageRow): Message {
  return {
    id: row.id,
    listingId: row.listing_id,
    senderId: row.sender_id,
    receiverId: row.receiver_id,
    body: row.body,
    createdAt: row.created_at,
    readAt: row.read_at,
    ...(row.reply_to_id !== undefined && { replyToId: row.reply_to_id }),
  };
}

// The columns a Contact and an inbox/notification row are built from. The
// hydration queries select exactly these (CONTACT_COLUMNS / LISTING_SUMMARY_COLUMNS)
// instead of '*': a listings row is mostly its description and two URL arrays,
// and one row is pulled per conversation / per notification. (The inbox does
// want the URL arrays — see LISTING_THUMB_COLUMNS below — but still not the
// description.)
export type ContactRow = Pick<ProfileRow, 'id' | 'name' | 'initials' | 'avatar_color' | 'avatar_url'>;
export type ListingSummaryRow = Pick<ListingRow, 'id' | 'title' | 'price' | 'seller_id' | 'is_free' | 'is_trade'>;
export const CONTACT_COLUMNS = 'id, name, initials, avatar_color, avatar_url';
export const LISTING_SUMMARY_COLUMNS = 'id, title, price, seller_id, is_free, is_trade';

// Only the inbox needs photos and sold status alongside the listing summary.
export type ListingThumbRow = ListingSummaryRow & Pick<ListingRow, 'thumb_urls' | 'image_urls' | 'status'>;
export const LISTING_THUMB_COLUMNS = `${LISTING_SUMMARY_COLUMNS}, thumb_urls, image_urls, status`;

// Grid-sized photo for a listing, or null when it has none. Same positional
// fallback as toListing (0023): a row written before thumbnails existed, or
// one whose thumbs were cleared by an approved photo edit, falls back to the
// full-res image rather than rendering nothing.
function listingThumbUrl(row: ListingThumbRow): string | null {
  return row.thumb_urls[0] ?? row.image_urls[0] ?? null;
}

// Chat-header display info from a profile row (conversations list path).
export function toContact(row: ContactRow): Contact {
  return {
    id: row.id,
    name: row.name,
    initials: row.initials ?? deriveInitials(row.name),
    avatarColor: row.avatar_color ?? pickAvatarColor(row.id),
    avatarUrl: row.avatar_url,
  };
}

// Same, from a Listing's nested Seller (ListingDetail "Message" entry point,
// where no profile row is in hand). Seller doesn't carry initials/avatar_color,
// so both fall back to the derived/deterministic values — the id-seeded palette
// keeps the color stable across screens for profiles that never set one.
export function sellerToContact(seller: Seller): Contact {
  return {
    id: seller.id,
    name: seller.name,
    initials: deriveInitials(seller.name),
    avatarColor: pickAvatarColor(seller.id),
    avatarUrl: seller.avatarUrl,
  };
}

// Blocked-users screen rows (0033). Same initials/color fallbacks as
// toContact, keyed by the blocked user's id so colors match everywhere else.
export function toBlockedUser(row: BlockedUserRow): BlockedUser {
  return {
    id: row.blocked_id,
    name: row.name,
    initials: row.initials ?? deriveInitials(row.name),
    avatarColor: row.avatar_color ?? pickAvatarColor(row.blocked_id),
    avatarUrl: row.avatar_url,
  };
}

type ConversationParts = {
  partner: ContactRow;
  // Null when the listing row is gone or RLS-hidden; the thread still renders.
  listing: ListingThumbRow | null;
  lastMessage: MessageRow;
  unreadCount: number;
  currentUserId: string;
};

export function toConversation(parts: ConversationParts): Conversation {
  const { partner, listing, lastMessage, unreadCount, currentUserId } = parts;
  return {
    partnerId: partner.id,
    partner: toContact(partner),
    listingId: lastMessage.listing_id,
    listingTitle: listing?.title ?? null,
    listingPrice: listing?.price ?? null,
    listingIsFree: listing?.is_free,
    listingIsTrade: listing?.is_trade,
    listingThumbUrl: listing ? listingThumbUrl(listing) : null,
    listingSold: listing?.status === 'sold',
    lastMessageMine: lastMessage.sender_id === currentUserId,
    lastMessage: lastMessage.body,
    lastMessageId: lastMessage.id,
    lastCreatedAt: lastMessage.created_at,
    lastMessageAt: timeAgo(lastMessage.created_at),
    unreadCount,
    // "Selling" = the thread is about my listing. Without a visible listing row
    // we can't tell, so default to Buying (the common buyer-initiated case).
    type: listing && listing.seller_id === currentUserId ? 'Selling' : 'Buying',
  };
}

// --- Notifications (AX-601/602) ---------------------------------------------

type NotificationParts = {
  row: NotificationRow;
  // null => actor RLS-hidden (blocked); the repository drops these rows before
  // they reach this mapper.
  actor: ContactRow | null;
  listing: ListingSummaryRow | null;
};

// notifications.changes (0062), in words: "the price and photos". Null for a row
// from before 0062, and for anything this version has no word for.
const CHANGE_LABEL: Record<string, string> = {
  title: 'title',
  photos: 'photos',
  category: 'category',
  condition: 'condition',
  price: 'price',
  description: 'description',
  pickup: 'pickup spot',
  course_code: 'course code',
};

function describeChanges(changes: string[] | null): string | null {
  const words = (changes ?? []).map((c) => CHANGE_LABEL[c]).filter(Boolean);
  if (words.length === 0) return null;
  if (words.length > 3) return 'several details';
  const last = words[words.length - 1];
  return words.length === 1 ? `the ${last}` : `the ${words.slice(0, -1).join(', ')} and ${last}`;
}

export function toNotification(parts: NotificationParts): Notification {
  const { row, actor, listing } = parts;
  const actorName = actor?.name ?? 'Someone';
  const title = listing?.title ?? null;
  const changes = describeChanges(row.changes);
  const message = row.type === 'search_match'
    ? 'A new listing matches one of your saved searches'
    : row.type === 'message'
      ? title
        ? `${actorName} sent you a message about "${title}"`
        : `${actorName} sent you a message`
      : row.type === 'listing_edited'
        ? changes
          ? `${actorName} changed ${changes} of ${title ? `"${title}"` : 'a listing you saved or asked about'}`
          : `${actorName} updated ${title ? `"${title}"` : 'a listing you saved or asked about'}`
        : // Never says who, even for a row written before 0061 removed the saver.
          title
          ? `Someone saved your listing "${title}"`
          : 'Someone saved your listing';
  return {
    id: row.id,
    type: row.type as NotificationType,
    actor: actor ? toContact(actor) : null,
    actorId: row.actor_id,
    listingId: row.listing_id,
    listingTitle: title,
    listingPrice: listing?.price ?? null,
    listingIsFree: listing?.is_free,
    listingIsTrade: listing?.is_trade,
    message,
    timeAgo: timeAgo(row.created_at),
    createdAt: row.created_at,
    read: row.read,
  };
}
