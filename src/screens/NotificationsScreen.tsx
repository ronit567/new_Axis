import { errorMessage } from '../lib/errors';
import { useState, useCallback, useRef, ComponentProps } from 'react';
import {
  View,
  Text,
  StyleSheet,
  RefreshControl,
  Animated,
  useWindowDimensions,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import SkeletonLoader from '../components/SkeletonLoader';
import ErrorState from '../components/ErrorState';
import EmptyState from '../components/EmptyState';
import PressableScale from '../components/PressableScale';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import { haptics } from '../lib/haptics';
import { RootStackParamList, Notification, NotificationType } from '../types';
import {
  useNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  useUnreadNotificationCount,
} from '../hooks/useNotifications';

type Props = NativeStackScreenProps<RootStackParamList, 'Notifications'>;

type IoniconsName = ComponentProps<typeof Ionicons>['name'];

const icons: Record<NotificationType, IoniconsName> = {
  message: 'chatbubble-outline',
  listing_saved: 'heart-outline',
  listing_edited: 'create-outline',
  search_match: 'search-outline',
};

function isToday(iso: string): boolean {
  const date = new Date(iso);
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function NotifItem({ item, onPress }: { item: Notification; onPress: () => void }) {
  const icon = icons[item.type];
  const unread = !item.read;
  return (
    <PressableScale
      style={styles.item}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      scaleTo={0.97}
      accessibilityRole="button"
      accessibilityLabel={item.message}
      accessibilityState={{ selected: unread }}
    >
      {({ pressed }) => (
        <>
          <View style={styles.iconCircle}>
            <Ionicons name={pressed ? icon.replace(/-outline$/, '') as IoniconsName : icon}
              size={20} color={COLORS.textSecondary} />
          </View>
          <View style={styles.itemContent}>
            <Text style={[styles.itemText, unread && styles.itemTextUnread]}>{item.message}</Text>
            <Text style={styles.itemTime}>{item.timeAgo}</Text>
          </View>
          {unread && <View style={styles.unreadDot} />}
        </>
      )}
    </PressableScale>
  );
}

export default function NotificationsScreen({ navigation }: Props) {
  const { data: loaded, isLoading, isError, error: loadError, refetch } = useNotifications();
  const data = loaded ?? [];
  const { data: unreadCount, isError: countFailed, refetch: refreshCount } = useUnreadNotificationCount();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();

  // Handed to ScreenHeader, which fades its hairline in as content slides
  // beneath — the interpolation itself now lives there rather than being
  // re-derived on every screen that wants the effect.
  const scrollY = useRef(new Animated.Value(0)).current;
  const onScroll = Animated.event(
    [{ nativeEvent: { contentOffset: { y: scrollY } } }],
    { useNativeDriver: true },
  );

  // Spinner only for user-initiated pulls — background refetches from realtime
  // invalidation must not replay the pull-to-refresh animation.
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([refetch(), refreshCount()]);
    } finally {
      setRefreshing(false);
    }
  }, [refetch, refreshCount]);

  const todayNotifs = data.filter(n => isToday(n.createdAt));
  const earlierNotifs = data.filter(n => !isToday(n.createdAt));

  const handleNotifPress = (item: Notification) => {
    markRead.mutate(item.id);
    if (item.type === 'message' && item.actor && item.actorId) {
      navigation.navigate('Chat', {
        listingId: item.listingId,
        partnerId: item.actorId,
        partner: item.actor,
        listingTitle: item.listingTitle ?? undefined,
        listingPrice: item.listingPrice ?? undefined,
        listingIsFree: item.listingIsFree,
        listingIsTrade: item.listingIsTrade,
      });
    } else if (item.type !== 'message' && item.listingId) {
      navigation.navigate('ListingDetail', { listingId: item.listingId });
    }
  };

  const { width, fontScale } = useWindowDimensions();
  const stackAction = width < 354 || fontScale > 1.1;
  // The count includes unread notifications older than this list, which only
  // this button can clear.
  const markAllButton = (countFailed || unreadCount === undefined || unreadCount > 0 || data.some(n => !n.read)) && (
    <PressableScale
      style={styles.markAllButton}
      onPress={() => {
        haptics.tap();
        markAll.mutate();
      }}
      scaleTo={0.94}
      accessibilityRole="button"
      accessibilityLabel="Mark all notifications read"
    >
      <Text style={styles.markAll} maxFontSizeMultiplier={1.6}>Mark all read</Text>
    </PressableScale>
  );

  return (
    <Screen background="surface">
      <ScreenHeader
        title="Notifications"
        variant="large"
        onBack={() => navigation.goBack()}
        scrollY={scrollY}
        trailing={!stackAction && markAllButton}
      />
      {stackAction && markAllButton && <View style={styles.stacked}>{markAllButton}</View>}

      {isLoading ? (
        <View style={styles.body}>
          <Text style={styles.sectionLabel}>TODAY</Text>
          {[0, 1].map(i => (
            <View key={i} style={styles.item}>
              <SkeletonLoader width={42} height={42} borderRadius={21} />
              <View style={styles.skeletonContent}>
                <SkeletonLoader width="90%" height={13} />
                <SkeletonLoader width="30%" height={11} />
              </View>
            </View>
          ))}
          <Text style={[styles.sectionLabel, { marginTop: 20 }]}>EARLIER</Text>
          {[0, 1, 2].map(i => (
            <View key={i} style={styles.item}>
              <SkeletonLoader width={42} height={42} borderRadius={21} />
              <View style={styles.skeletonContent}>
                <SkeletonLoader width="90%" height={13} />
                <SkeletonLoader width="30%" height={11} />
              </View>
            </View>
          ))}
        </View>
      ) : isError && loaded === undefined ? (
        <ErrorState
          message={errorMessage(loadError, "Something went wrong. Please try again.")}
          onRetry={() => refetch()}
        />
      ) : data.length === 0 ? (
        <EmptyState
          icon="notifications-outline"
          title="You're all caught up! No new notifications right now."
          ctaLabel="Go to feed"
          onCta={() => navigation.goBack()}
        />
      ) : (
        <Animated.ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.body}
          onScroll={onScroll}
          scrollEventThrottle={16}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={COLORS.primary}
              colors={[COLORS.primary]}
            />
          }
        >
          {/* Today */}
          {todayNotifs.length > 0 && (
            <>
              <Text style={styles.sectionLabel}>TODAY</Text>
              {todayNotifs.map(item => (
                <NotifItem key={item.id} item={item} onPress={() => handleNotifPress(item)} />
              ))}
            </>
          )}

          {/* Earlier */}
          {earlierNotifs.length > 0 && (
            <>
              <Text style={[styles.sectionLabel, { marginTop: todayNotifs.length > 0 ? 20 : 0 }]}>
                EARLIER
              </Text>
              {earlierNotifs.map(item => (
                <NotifItem key={item.id} item={item} onPress={() => handleNotifPress(item)} />
              ))}
            </>
          )}
        </Animated.ScrollView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  stacked: { alignItems: 'flex-end', paddingRight: 12 },
  markAllButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  markAll: { fontSize: SIZES.md, color: COLORS.primary, fontFamily: FONTS.semibold },
  body: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40 },
  sectionLabel: { fontSize: SIZES.md, fontFamily: FONTS.semibold, color: COLORS.textSecondary, marginBottom: 4 },
  item: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 14 },
  iconCircle: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center', justifyContent: 'center',
  },
  itemContent: { flex: 1 },
  skeletonContent: { flex: 1, gap: 7 },
  itemText: { fontSize: SIZES.base, color: COLORS.textSecondary, lineHeight: 21 },
  itemTextUnread: { color: COLORS.text, fontFamily: FONTS.semibold },
  itemTime: { fontSize: SIZES.sm, color: COLORS.textMuted, marginTop: 3 },
  unreadDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.primary },
});
