import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { FlatList, RefreshControl, Share, StyleSheet, Text, View } from 'react-native';
import type { NavigationProp } from '@react-navigation/native';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import type { Listing, MyListing, RootStackParamList, SellerProfile } from '../types';
import { gridColumnsFor, useContentWidth } from '../lib/layout';
import { isGridSpacer, withGridSpacer, type GridSpacer } from '../lib/gridSpacer';
import { studyLine } from '../lib/formatYear';
import { haptics } from '../lib/haptics';
import { FLOATING_TAB_BAR_CLEARANCE } from './BottomTabBar';
import Screen from './layout/Screen';
import ScreenHeader from './layout/ScreenHeader';
import HeaderIconButton from './layout/HeaderIconButton';
import Avatar from './Avatar';
import VerifiedTick from './VerifiedTick';
import ListingCard from './ListingCard';
import ListingCardSkeleton from './ListingCardSkeleton';
import { listingGridStyles } from './listingGridStyles';
import PressableScale from './PressableScale';

type Item = MyListing | Listing;
type Props = {
  navigation: NavigationProp<RootStackParamList>;
  profile: SellerProfile;
  sold?: number;
  listings: Item[];
  loading: boolean;
  empty: ReactNode;
  onRefresh: () => Promise<unknown>;
  sellerActions?: {
    message?: () => void;
    report?: () => void;
    save?: (item: Listing) => void;
  };
};

export default function ProfilePage({
  navigation, profile, sold, listings, loading, empty, onRefresh, sellerActions,
}: Props) {
  const [refreshing, setRefreshing] = useState(false);
  const columns = gridColumnsFor(useContentWidth());
  const data = useMemo(() => withGridSpacer(listings, columns), [listings, columns]);
  const study = studyLine(profile);
  const history = [
    profile.joinedDate && `Joined ${profile.joinedDate}`,
    sold && sold > 0 ? `${sold} sold` : null,
  ].filter(Boolean).join(' · ');
  const action = sellerActions ? sellerActions.message : () => navigation.navigate('EditProfile');
  const open = useCallback((item: Item) => {
    navigation.navigate('ListingDetail', { listingId: item.id });
  }, [navigation]);
  const save = sellerActions?.save;
  const renderItem = useCallback(({ item }: { item: Item | GridSpacer }) => {
    if (isGridSpacer(item)) return <View style={styles.spacer} />;
    const age = item.postedAgo?.replace(/ ago$/, '');
    const meta = item.status === 'sold' ? 'Sold' : ['Active', age].filter(Boolean).join(' · ');
    return <ListingCard item={item} onPress={open} onSave={save} meta={meta} />;
  }, [open, save]);

  const share = async () => {
    haptics.tap();
    try {
      await Share.share({ message: `${profile.name} is on Axis — check out their listings` });
    } catch {
      // The system share sheet can be dismissed without sharing.
    }
  };

  const header = (
    <>
      <View style={styles.identity}>
        <Avatar url={profile.avatarUrl} initials={profile.initials} color={COLORS.primaryTint}
          size={60} textStyle={styles.initials} />
        <View style={styles.spacer}>
          <View style={styles.nameRow}>
            <Text style={styles.name} maxFontSizeMultiplier={1.4}>{profile.name}</Text>
            {profile.verified && <VerifiedTick size={17} />}
          </View>
          {!!study && <Text style={styles.detail}>{study}</Text>}
          {!!history && <Text style={styles.detail}>{history}</Text>}
        </View>
      </View>
      {!!profile.bio?.trim() && <Text style={styles.bio}>{profile.bio.trim()}</Text>}
      {action && (
        <PressableScale style={styles.action} onPress={action} accessibilityRole="button"
          accessibilityLabel={sellerActions ? 'Message seller' : 'Edit profile'}>
          <Text style={styles.actionText} maxFontSizeMultiplier={1.4}>{sellerActions ? 'Message' : 'Edit profile'}</Text>
        </PressableScale>
      )}
      <View style={styles.section}>
        <Text style={styles.heading} accessibilityRole="header" maxFontSizeMultiplier={1.4}>
          {sellerActions ? 'Listings' : 'My listings'}
        </Text>
        {!sellerActions && (
          <PressableScale accessibilityRole="button" accessibilityLabel="Manage listings"
            onPress={() => navigation.navigate('ManageListings')} hitSlop={12}>
            <Text style={styles.link}>Manage</Text>
          </PressableScale>
        )}
      </View>
    </>
  );

  return (
    <Screen background="surface">
      <ScreenHeader
        variant="large"
        title="Profile"
        onBack={sellerActions ? () => navigation.goBack() : undefined}
        trailing={
          <>
            <HeaderIconButton plain icon="share-outline" size={23} color={COLORS.text}
              accessibilityLabel="Share profile" onPress={share} />
            {!sellerActions && (
              <HeaderIconButton plain icon="settings-outline" size={23} color={COLORS.text}
                accessibilityLabel="Settings" onPress={() => navigation.navigate('Settings')} />
            )}
            {sellerActions?.report && (
              <HeaderIconButton plain icon="ellipsis-horizontal" size={23} color={COLORS.text}
                accessibilityLabel="Report or block" onPress={sellerActions.report} />
            )}
          </>
        }
      />
      <FlatList
        key={columns}
        numColumns={columns}
        data={data}
        keyExtractor={item => item.id}
        renderItem={renderItem}
        columnWrapperStyle={listingGridStyles.row}
        contentContainerStyle={[styles.list, !sellerActions && styles.tab]}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={header}
        ListEmptyComponent={loading ? (
          <View style={listingGridStyles.row}>
            {Array.from({ length: columns }, (_, i) => <ListingCardSkeleton key={i} />)}
          </View>
        ) : <View style={styles.empty}>{empty}</View>}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              try { await onRefresh(); } finally { setRefreshing(false); }
            }}
            tintColor={COLORS.primary}
            colors={[COLORS.primary]}
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  spacer: { flex: 1 },
  list: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 40 },
  tab: { paddingBottom: FLOATING_TAB_BAR_CLEARANCE },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  initials: { fontSize: SIZES.xxl, fontFamily: FONTS.bold, color: COLORS.primary },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontSize: SIZES.xl, lineHeight: 25, letterSpacing: -0.46, fontFamily: FONTS.bold, color: COLORS.text },
  detail: { fontSize: SIZES.md, lineHeight: 18, color: COLORS.textSecondary },
  bio: { marginTop: 16, fontSize: SIZES.base, lineHeight: 21, color: COLORS.textSecondary },
  action: {
    marginTop: 11, minHeight: 44, paddingVertical: 7, paddingHorizontal: 15,
    alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center',
    backgroundColor: COLORS.primaryTint, borderRadius: 14,
  },
  actionText: { fontFamily: FONTS.semibold, fontSize: SIZES.base, textAlign: 'center', color: COLORS.primary },
  section: { flexDirection: 'row', alignItems: 'baseline', gap: 12, marginTop: 18, marginBottom: 12 },
  heading: { flex: 1, fontSize: 22, letterSpacing: -0.45, fontFamily: FONTS.bold, color: COLORS.text },
  link: { fontSize: SIZES.md, lineHeight: 18, fontWeight: '500', color: COLORS.primary },
  empty: { flex: 1, minHeight: 240 },
});
