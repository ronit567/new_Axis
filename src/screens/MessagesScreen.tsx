import { inboxTime } from '../lib/timeAgo';
import { errorMessage } from '../lib/errors';
import { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  RefreshControl,
  Animated,
  Alert,
} from 'react-native';
import { NavigationProp } from '@react-navigation/native';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import { FLOATING_TAB_BAR_CLEARANCE } from '../components/BottomTabBar';
import SkeletonLoader from '../components/SkeletonLoader';
import ErrorState from '../components/ErrorState';
import EmptyState from '../components/EmptyState';
import { Ionicons } from '@expo/vector-icons';
import RemoteImage from '../components/RemoteImage';
import PressableScale from '../components/PressableScale';
import BottomSheet from '../components/layout/BottomSheet';
import SheetOptions from '../components/layout/SheetOptions';
import SwipeableRow from '../components/SwipeableRow';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import { haptics } from '../lib/haptics';
import { useConversations, useDeleteConversation } from '../hooks/useMessages';
import { Conversation, RootStackParamList } from '../types';
import ScrollHairline from '../components/layout/ScrollHairline';
import { useScrollHairline } from '../hooks/useScrollHairline';

type Props = {
  navigation: NavigationProp<RootStackParamList>;
  /**
   * Switches the parent tab container to Home. Required because MainScreen
   * owns the active tab in local state, not navigation state — so this screen
   * can't reach Home with a `navigate` call: it is already rendered *inside*
   * the `Main` route, and navigating there is a no-op. Optional so the screen
   * still works if it's ever pushed as a standalone `Messages` stack route,
   * where falling back to `navigate('Main')` is the correct behaviour.
   */
  onBrowseListings?: () => void;
};

const FILTERS = ['All', 'Buying', 'Selling'];

export default function MessagesScreen({ navigation, onBrowseListings }: Props) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [activeFilter, setActiveFilter] = useState('All');
  const { data, isPending, isError, error: loadError, refetch } = useConversations();

  const { onScroll, hairlineOpacity } = useScrollHairline();

  // Spinner only for user-initiated pulls — background refetches from realtime
  // invalidation must not replay the pull-to-refresh animation.
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const conversations = data ?? [];
  const filtered =
    activeFilter === 'All'
      ? conversations
      : conversations.filter(c => c.type === activeFilter);

  const keyExtractor = useCallback(
    (item: Conversation) => `${item.listingId ?? 'none'}|${item.partnerId}`,
    [],
  );

  const deleteConversation = useDeleteConversation();

  // Only one row may sit open at a time, so the revealed Delete button is
  // never ambiguous about which thread it belongs to. Held in a ref, not
  // state: opening a row must not re-render the list, and the list is the one
  // thing on screen that has to stay smooth while a finger is on it.
  const openRowRef = useRef<(() => void) | null>(null);
  const handleRowOpen = useCallback((close: () => void) => {
    if (openRowRef.current && openRowRef.current !== close) openRowRef.current();
    openRowRef.current = close;
  }, []);
  // A row left open while the user scrolls away is a stale destructive control
  // sitting under their thumb. Scrolling closes it, as it does in Mail.
  const closeOpenRow = useCallback(() => openRowRef.current?.(), []);

  // The write itself, shared by both routes to it. Deleting is per-user
  // (0052): the other person keeps the thread, so a failure here costs nothing
  // but the row coming back — `restore` is what puts it back, since the swipe
  // has already animated it away by the time the request resolves.
  const runDelete = useCallback(
    (item: Conversation, restore?: () => void) => {
      deleteConversation.mutate(
        { partnerId: item.partnerId, listingId: item.listingId },
        {
          onError: (error) => {
            restore?.();
            Alert.alert(
              "Couldn't delete",
              errorMessage(error, 'Please try again.'),
            );
          },
        },
      );
    },
    [deleteConversation],
  );

  // The screen-reader route to the same action. A swipe is invisible to
  // VoiceOver, so there is no reveal step to serve as the confirmation the way
  // the exposed Delete button does for sighted users — which is why this path,
  // and only this path, keeps the Alert. The copy warns about neither person
  // losing the thread, only that this inbox is being cleared and that a reply
  // brings it back; "permanently delete" would be untrue.
  const confirmDelete = useCallback(
    (item: Conversation) => {
      haptics.impact();
      const subject = item.listingTitle ?? item.partner.name;
      Alert.alert(
        'Delete conversation',
        `This removes "${subject}" from your inbox. ${item.partner.name} keeps their copy, and the chat comes back if they reply.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => runDelete(item),
          },
        ],
      );
    },
    [runDelete],
  );

  const renderItem = useCallback(
    ({ item }: { item: Conversation }) => {
      const listing = item.listingTitle
        ? (item.listingSold ? `Sold · ${item.listingTitle}` : item.listingTitle)
        : item.listingId ? 'Listing unavailable' : null;
      const unread = item.unreadCount > 0;
      const preview = item.lastMessageMine ? `You: ${item.lastMessage}` : item.lastMessage;
      const label = [
        item.partner.name, unread && `${item.unreadCount} unread`, listing, preview, item.lastMessageAt,
      ].filter(Boolean).join(', ');

      return (
        <SwipeableRow
          actionLabel="Delete"
          onOpen={handleRowOpen}
          background={COLORS.white}
          onAction={restore => runDelete(item, restore)}
        >
          <TouchableOpacity
            style={styles.row}
            activeOpacity={0.75}
            onPress={() => navigation.navigate('Chat', {
              listingId: item.listingId,
              partnerId: item.partnerId,
              partner: item.partner,
              listingTitle: item.listingTitle ?? undefined,
              listingPrice: item.listingPrice ?? undefined,
              listingIsFree: item.listingIsFree,
              listingIsTrade: item.listingIsTrade,
              listingThumbUrl: item.listingThumbUrl ?? undefined,
            })}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityActions={[{ name: 'delete', label: 'Delete conversation' }]}
            onAccessibilityAction={event => {
              if (event.nativeEvent.actionName === 'delete') confirmDelete(item);
            }}
          >
            <View style={styles.thumb}>
              <Ionicons name="image-outline" size={24} color={COLORS.textSecondary} />
              {item.listingThumbUrl && (
                <RemoteImage uri={item.listingThumbUrl} style={StyleSheet.absoluteFill}
                  contentFit="cover" accessibilityIgnoresInvertColors />
              )}
              {unread && <View style={styles.dot} />}
            </View>
            <View style={styles.rowContent}>
              <View style={styles.rowTop}>
                <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={1.6}>
                  {item.partner.name}
                </Text>
                <Text style={styles.time} maxFontSizeMultiplier={1.4}>
                  {item.lastCreatedAt ? inboxTime(item.lastCreatedAt) : item.lastMessageAt.replace(/ ago$/, '')}
                </Text>
              </View>
              {listing && (
                <Text style={styles.secondary} numberOfLines={1} maxFontSizeMultiplier={1.6}>
                  {listing}
                </Text>
              )}
              <Text style={[styles.secondary, unread && styles.unread]} numberOfLines={2} maxFontSizeMultiplier={1.6}>
                {preview}
              </Text>
            </View>
          </TouchableOpacity>
        </SwipeableRow>
      );
    },
    [navigation, confirmDelete, handleRowOpen, runDelete],
  );

  return (
    <Screen background="surface">
      <View>
        <ScreenHeader
          variant="large"
          title="Inbox"
          trailing={conversations.length > 0 && (
            <PressableScale
              style={styles.filterButton}
              accessibilityRole="button"
              accessibilityLabel={`Filter messages, ${activeFilter}`}
              onPress={() => {
                closeOpenRow();
                haptics.tap();
                setFilterOpen(true);
              }}
            >
              {({ pressed }) => (
                <>
                  {activeFilter !== 'All' && (
                    <Text style={styles.filter} maxFontSizeMultiplier={1.4}>{activeFilter}</Text>
                  )}
                  <Ionicons name={pressed || activeFilter !== 'All' ? 'filter' : 'filter-outline'}
                    size={22} color={activeFilter === 'All' ? COLORS.text : COLORS.primary} />
                </>
              )}
            </PressableScale>
          )}
        />
        <ScrollHairline opacity={hairlineOpacity} />
      </View>
      <BottomSheet title="Filter messages" visible={filterOpen} onClose={() => setFilterOpen(false)}>
        <SheetOptions options={FILTERS} value={activeFilter} onSelect={filter => {
          setActiveFilter(filter);
          setFilterOpen(false);
        }} />
      </BottomSheet>
      {isPending ? (
        <View style={styles.listContent}>
          {[0, 1, 2, 3, 4].map(i => (
            <View key={i} style={styles.row}>
              <SkeletonLoader
                width={60}
                height={60}
                borderRadius={SIZES.borderRadius}
              />
              <View style={styles.skeletonRowContent}>
                <SkeletonLoader width="55%" height={14} />
                <SkeletonLoader width="30%" height={11} />
                <SkeletonLoader width="75%" height={12} />
              </View>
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
          data={filtered}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          ItemSeparatorComponent={InboxDivider}
          showsVerticalScrollIndicator={false}
          onScroll={onScroll}
          onScrollBeginDrag={closeOpenRow}
          scrollEventThrottle={16}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            conversations.length > 0 ? (
              // Threads exist, just none under this filter — don't imply an
              // empty inbox.
              <EmptyState
                icon="chatbubble-ellipses-outline"
                title={`No ${activeFilter.toLowerCase()} conversations yet.`}
                ctaLabel="Show all"
                onCta={() => setActiveFilter('All')}
              />
            ) : (
              <EmptyState
                icon="chatbubble-ellipses-outline"
                title="No conversations yet. Start a chat by messaging a seller on any listing."
                ctaLabel="Browse listings"
                onCta={() =>
                  onBrowseListings ? onBrowseListings() : navigation.navigate('Main')
                }
              />
            )
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={COLORS.primary}
              colors={[COLORS.primary]}
            />
          }
        />
      )}
    </Screen>
  );
}

function InboxDivider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  filterButton: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 11, minHeight: 44 },
  filter: { fontSize: SIZES.base, color: COLORS.primary, fontWeight: '600' },
  listContent: { paddingTop: 4, paddingBottom: FLOATING_TAB_BAR_CLEARANCE },
  row: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 14,
    paddingHorizontal: 16, paddingVertical: 12,
  },
  thumb: {
    width: 58, height: 58, borderRadius: 15, borderCurve: 'continuous',
    backgroundColor: COLORS.surfaceAlt, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
  },
  rowContent: { flex: 1 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: SIZES.base, lineHeight: 20, fontFamily: FONTS.semibold, color: COLORS.text },
  secondary: { fontSize: SIZES.md, lineHeight: 18, color: COLORS.textSecondary },
  time: { fontSize: SIZES.sm, color: COLORS.textMuted },
  unread: { color: COLORS.text, fontWeight: '600' },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 88, marginRight: 16, backgroundColor: COLORS.separator },
  dot: {
    position: 'absolute', top: 3, right: 3, width: 11, height: 11, borderRadius: 6,
    borderWidth: 1.5, borderColor: COLORS.white, backgroundColor: COLORS.primary,
  },
  skeletonRowContent: { flex: 1, gap: 8 },
});
