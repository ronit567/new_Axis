import { errorMessage } from '../lib/errors';
import ErrorState from '../components/ErrorState';
import { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Alert,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import SkeletonLoader from '../components/SkeletonLoader';
import EmptyState from '../components/EmptyState';
import PressableScale from '../components/PressableScale';
import RemoteImage from '../components/RemoteImage';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import HeaderIconButton from '../components/layout/HeaderIconButton';
import { haptics } from '../lib/haptics';
import { formatPrice } from '../lib/formatPrice';
import {
  useMyListings,
  useMarkListingSold,
  useRelistListing,
  useDeleteListing,
} from '../hooks/useListings';
import { RootStackParamList, MyListing } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'ManageListings'>;

const TABS = ['Active', 'Sold'];

export default function ManageListingsScreen({ navigation }: Props) {
  const { data: cached, isLoading, isError, error, refetch } = useMyListings();
  const listings = cached ?? [];
  const loadFailed = isError && cached === undefined;
  const markSold = useMarkListingSold();
  const relist = useRelistListing();
  const deleteListing = useDeleteListing();
  const [activeTab, setActiveTab] = useState('Active');

  const filtered = listings.filter(l =>
    activeTab === 'Active' ? l.status === 'active' : l.status === 'sold',
  );

  const surface = (title: string) => (e: unknown) =>
    Alert.alert(title, errorMessage(e, 'Please try again.'));

  const handleMarkSold = (item: MyListing) => {
    haptics.impact();
    markSold.mutate(item.id, { onError: surface("Couldn't mark as sold") });
  };
  const handleRelist = (item: MyListing) => {
    haptics.impact();
    relist.mutate(item.id, { onError: surface("Couldn't relist") });
  };
  const handleDelete = (item: MyListing) => {
    haptics.tap();
    Alert.alert('Delete listing?', 'This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => deleteListing.mutate(item.id, { onError: surface("Couldn't delete") }),
      },
    ]);
  };

  const renderItem = ({ item }: { item: MyListing }) => {
    const isSold = item.status === 'sold';
    return (
      <View style={styles.row}>
        <View style={styles.summary}>
          <View style={styles.thumb}>
            {item.thumbUrls[0] ? (
              <RemoteImage uri={item.thumbUrls[0]} style={StyleSheet.absoluteFill} contentFit="cover" />
            ) : (
              <Ionicons name="image-outline" size={22} color={COLORS.textMuted} />
            )}
            {isSold && (
              <View style={styles.soldOverlay}>
                <Text style={styles.soldOverlayText} maxFontSizeMultiplier={1.2}>SOLD</Text>
              </View>
            )}
          </View>
          <View style={styles.info}>
            <Text style={styles.title} numberOfLines={2}>{item.title}</Text>
            <Text style={styles.price}>
              {formatPrice({ ...item, price: isSold ? item.soldFor ?? item.price : item.price })}
            </Text>
            <View style={styles.statsRow}>
              <Text style={styles.statText}>{isSold ? 'Sold' : 'Active'}</Text>
              <View style={styles.statChip}>
                <Ionicons name="eye-outline" size={13} color={COLORS.textMuted} />
                <Text style={styles.statText}>{item.views}</Text>
              </View>
              <View style={styles.statChip}>
                <Ionicons name="heart-outline" size={13} color={COLORS.textMuted} />
                <Text style={styles.statText}>{item.saves}</Text>
              </View>
              <Text style={styles.statText}>{item.postedAgo}</Text>
            </View>
          </View>
        </View>

        {/* Actions */}
        <View style={styles.actions}>
          {!isSold ? (
            <>
              <PressableScale
                style={styles.actionBtn}
                scaleTo={0.96}
                onPress={() => {
                  haptics.tap();
                  navigation.navigate('EditListing', { listingId: item.id });
                }}
                accessibilityLabel={`Edit ${item.title}`}
                accessibilityRole="button"
              >
                <Text style={styles.actionText}>Edit</Text>
              </PressableScale>
              <PressableScale
                style={styles.actionBtn}
                scaleTo={0.96}
                onPress={() => handleMarkSold(item)}
                accessibilityLabel={`Mark ${item.title} as sold`}
                accessibilityRole="button"
              >
                <Text style={styles.actionText}>Mark sold</Text>
              </PressableScale>
            </>
          ) : (
            <PressableScale
              style={styles.actionBtn}
              scaleTo={0.96}
              onPress={() => handleRelist(item)}
              accessibilityLabel={`Relist ${item.title}`}
              accessibilityRole="button"
            >
              <Text style={styles.actionText}>Relist</Text>
            </PressableScale>
          )}
          <PressableScale
            style={[styles.actionBtn, styles.deleteBtn]}
            scaleTo={0.92}
            onPress={() => handleDelete(item)}
            accessibilityLabel={`Delete ${item.title}`}
            accessibilityRole="button"
          >
            {({ pressed }) => <Ionicons name={pressed ? 'trash' : 'trash-outline'} size={20} color={COLORS.error} />}
          </PressableScale>
        </View>
      </View>
    );
  };

  const activeCount = listings.filter(l => l.status === 'active').length;
  const soldCount = listings.filter(l => l.status === 'sold').length;

  return (
    <Screen background="surface">
      <ScreenHeader
        title="My listings"
        onBack={() => navigation.goBack()}
        variant="large"
        trailing={
          <HeaderIconButton
            plain icon="add"
            accessibilityLabel="Create new listing"
            color={COLORS.primary}
            size={24}
            onPress={() => {
              haptics.tap();
              navigation.navigate('CreateListing');
            }}
          />
        }
      />

      <View style={styles.tabRow}>
        {TABS.map(tab => {
          const selected = activeTab === tab;
          const count = tab === 'Active' ? activeCount : soldCount;
          const label = `${tab}  ${isLoading || loadFailed ? '–' : count}`;
          return (
            <PressableScale
              key={tab}
              style={[styles.actionBtn, selected && styles.selected]}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => {
                haptics.tap();
                setActiveTab(tab);
              }}
            >
              <Text style={[styles.actionText, selected && styles.selectedText]}>{label}</Text>
            </PressableScale>
          );
        })}
      </View>

      {loadFailed ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : isLoading ? (
        <View style={styles.listContent}>
          {[0, 1, 2].map(i => (
            <View key={i} style={styles.row}>
              <View style={styles.summary}>
                <SkeletonLoader
                  width={54}
                  height={54}
                  borderRadius={SIZES.borderRadius}
                />
                <View style={styles.skeletonInfo}>
                  <SkeletonLoader width="70%" height={14} />
                  <SkeletonLoader width="30%" height={16} />
                  <SkeletonLoader width="50%" height={12} />
                </View>
              </View>
              <View style={styles.actions}>
                <SkeletonLoader width="100%" height={44} style={styles.skeletonAction} />
                <SkeletonLoader width="100%" height={44} style={styles.skeletonAction} />
              </View>
            </View>
          ))}
        </View>
      ) : (
      <FlatList
        data={filtered}
        renderItem={renderItem}
        keyExtractor={item => item.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          activeTab === 'Active' ? (
            <EmptyState
              icon="pricetags-outline"
              title="No active listings yet."
              ctaLabel="Post your first listing"
              onCta={() => navigation.navigate('CreateListing')}
            />
          ) : (
            <EmptyState
              icon="checkmark-circle-outline"
              iconColor={COLORS.westernGreen}
              iconBg={COLORS.successSoft}
              title="Nothing sold yet. Mark an item as sold to see it here."
              ctaLabel="View active listings"
              onCta={() => setActiveTab('Active')}
            />
          )
        }
      />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tabRow: { flexDirection: 'row', paddingHorizontal: 20, gap: 10, paddingVertical: 12 },
  selected: { backgroundColor: COLORS.primary },
  selectedText: { color: COLORS.white },
  listContent: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: 32 },
  row: { paddingVertical: 12, gap: 12 },
  summary: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  thumb: {
    width: 54, height: 54, borderRadius: SIZES.borderRadius, overflow: 'hidden',
    backgroundColor: COLORS.surfaceAlt, alignItems: 'center', justifyContent: 'center',
  },
  soldOverlay: {
    ...StyleSheet.absoluteFill, backgroundColor: COLORS.overlay, alignItems: 'center', justifyContent: 'center',
  },
  soldOverlayText: { color: COLORS.white, fontSize: SIZES.xs, fontFamily: FONTS.bold },
  info: { flex: 1, gap: 2 },
  skeletonInfo: { flex: 1, gap: 8 },
  skeletonAction: { flex: 1, borderRadius: SIZES.borderRadius },
  title: { fontSize: SIZES.base, fontFamily: FONTS.semibold, color: COLORS.text },
  price: { fontSize: SIZES.base, fontFamily: FONTS.bold, color: COLORS.text, fontVariant: ['tabular-nums'] },
  statsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 },
  statChip: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  statText: { fontSize: SIZES.sm, color: COLORS.textMuted, fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingVertical: 8,
    borderRadius: SIZES.borderRadius, backgroundColor: COLORS.surfaceAlt,
  },
  actionText: { fontSize: SIZES.base, fontFamily: FONTS.semibold, color: COLORS.text, textAlign: 'center' },
  deleteBtn: { flex: 0, width: 44 },
});
