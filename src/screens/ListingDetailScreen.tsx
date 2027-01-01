import { errorMessage } from '../lib/errors';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  useAnimatedValue,
  useWindowDimensions,
  ActivityIndicator,
  Animated,
  RefreshControl,
  Share,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Screen from '../components/layout/Screen';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { BlurTargetView, BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import { CURVE, DURATION, timing } from '../constants/motion';
import { RootStackParamList } from '../types';
import RemoteImage from '../components/RemoteImage';
import ImageViewerModal from '../components/ImageViewerModal';
import ReportModal from '../components/ReportModal';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import PressableScale from '../components/PressableScale';
import AnimatedIconToggle from '../components/AnimatedIconToggle';
import Avatar from '../components/Avatar';
import { haptics } from '../lib/haptics';
import { useContentWidth } from '../lib/layout';
import { studyLine } from '../lib/formatYear';
import {
  formatPrice,
  acceptsOffers,
  enquiryMessage,
  shareMessage,
} from '../lib/formatPrice';
import { useAuth } from '../context/AuthContext';
import DiscoveryListings from '../components/DiscoveryListings';
import { useListing, useMarkListingSold, useRelistListing, useDeleteListing } from '../hooks/useListings';
import { useToggleSaved } from '../hooks/useSavedListings';
import { useProfile } from '../hooks/useProfile';
import { useCreateReport } from '../hooks/useReports';
import { useBlockUser } from '../hooks/useBlocks';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useAccountGate } from '../hooks/useAccountGate';
import { ListingContinuation } from '../hooks/useListingNavigation';
import { listingShareUrl } from '../lib/listingLinks';
import { deriveInitials, sellerToContact } from '../repositories/mappers';

type Props = NativeStackScreenProps<RootStackParamList, 'ListingDetail'>;
const PHOTO_DOT_SIZE = 4;
const PHOTO_DOT_STEP = 9;

function useListingEntrance(listingId: string | undefined, reducedMotion: boolean) {
  const hero = useAnimatedValue(1);
  const summary = useAnimatedValue(1);
  const actions = useAnimatedValue(1);
  const enteredListing = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    if (!listingId) return;
    if (reducedMotion) {
      hero.setValue(1);
      summary.setValue(1);
      actions.setValue(1);
      enteredListing.current = listingId;
      return;
    }
    if (enteredListing.current === listingId) return;
    hero.setValue(0);
    summary.setValue(0);
    actions.setValue(0);
    const entrance = Animated.parallel([
      Animated.timing(hero, { ...timing(DURATION.slow, CURVE.enter), toValue: 1, isInteraction: false }),
      Animated.timing(summary, { ...timing(DURATION.base, CURVE.enter), toValue: 1, delay: 65, isInteraction: false }),
      Animated.timing(actions, { ...timing(DURATION.fast, CURVE.enter), toValue: 1, delay: 120, isInteraction: false }),
    ]);
    entrance.start(({ finished }) => {
      if (finished) enteredListing.current = listingId;
    });
    return () => {
      entrance.stop();
      hero.setValue(1);
      summary.setValue(1);
      actions.setValue(1);
    };
  }, [actions, hero, listingId, reducedMotion, summary]);

  return useMemo(() => ({
    photo: { transform: [{ scale: hero.interpolate({ inputRange: [0, 1], outputRange: [1.04, 1] }) }] },
    summary: {
      opacity: summary.interpolate({ inputRange: [0, 1], outputRange: [0.68, 1] }),
      transform: [{ translateY: summary.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
    },
    actions: {
      opacity: actions.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1] }),
      transform: [{ translateY: actions.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
    },
  }), [actions, hero, summary]);
}

export default function ListingDetailScreen({ navigation, route }: Props) {
  const { listingId, resumeMessage } = route.params;
  const { data: listing, isLoading, isError, error: loadError, refetch } = useListing(listingId);
  // Fetched alongside the listing so tapping through to the seller card has
  // real data ready; the nested `listing.seller` is a lightweight summary,
  // not the full SellerProfile the SellerProfile screen needs. A guest's
  // listing has no seller (0053), so there is nothing to fetch.
  const { data: sellerProfile } = useProfile(listing?.seller?.id ?? '');
  const toggleSavedMutation = useToggleSaved();
  const createReport = useCreateReport();
  const blockUser = useBlockUser();
  const markSold = useMarkListingSold();
  const relist = useRelistListing();
  const deleteListing = useDeleteListing();

  const [saved, setSaved] = useState(false);
  const [photo, setPhoto] = useState(0);
  const [reportVisible, setReportVisible] = useState(false);
  const [viewer, setViewer] = useState({ index: 0, visible: false });
  const insets = useSafeAreaInsets();
  const { user, isGuest } = useAuth();
  const rememberListing = useContext(ListingContinuation);
  // Saving, messaging, the seller and reporting all need an account; a guest
  // gets a sign-in prompt instead. Share works for everyone.
  const requireAccount = useAccountGate(navigation);
  const contentWidth = useContentWidth();
  const { width, height } = useWindowDimensions();
  const wide = width > contentWidth;
  const heroHeight = Math.round(Math.min(contentWidth * 430 / 390, height * 0.55));
  const contentRef = useRef<View>(null);
  const galleryRef = useRef<ScrollView>(null);
  const reducedMotion = useReducedMotion();
  const entrance = useListingEntrance(listing?.id, reducedMotion);
  const photoCount = listing?.imageUrls.length ?? 0;
  const currentPhoto = Math.max(0, Math.min(photo, photoCount - 1));
  const scrollY = useAnimatedValue(0);
  const galleryOffset = useAnimatedValue(0);
  const onGalleryScroll = useMemo(() => Animated.event(
    [{ nativeEvent: { contentOffset: { x: galleryOffset } } }],
    { useNativeDriver: true },
  ), [galleryOffset]);
  const photoProgress = useMemo(() => galleryOffset.interpolate({
    inputRange: [0, contentWidth * Math.max(1, photoCount - 1)],
    outputRange: [0, PHOTO_DOT_STEP * Math.max(1, photoCount - 1)],
    extrapolate: 'clamp',
  }), [contentWidth, galleryOffset, photoCount]);

  const moveToPhoto = useCallback((index: number, animated: boolean) => {
    setPhoto(index);
    const x = index * contentWidth;
    if (!animated) galleryOffset.setValue(x);
    galleryRef.current?.scrollTo({ x, animated });
  }, [contentWidth, galleryOffset]);

  useEffect(() => {
    setPhoto(0);
    setViewer({ index: 0, visible: false });
    galleryOffset.setValue(0);
    galleryRef.current?.scrollTo({ x: 0, animated: false });
  }, [galleryOffset, listingId, photoCount]);

  // Spinner only for user-initiated pulls — a background refetch (cache
  // invalidation after a save/edit) must not replay the pull animation.
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  // Requires a seller: a guest's listing has none and a guest has no id, and
  // `undefined === undefined` would otherwise hand them the owner controls.
  const isOwnListing = !!listing?.seller && user?.id === listing.seller.id;

  // `saved` is optimistic local state: flip immediately, roll back on failure.
  // The mutation takes the full listing with the pre-tap saved flag — local
  // state may be ahead of the query cache if the user toggles before a
  // refetch lands, so `saved` (not `listing.saved`) is the source of truth.
  const handleToggleSave = () => {
    if (!listing) return;
    haptics.tap();
    if (!requireAccount('save')) return;
    const wasSaved = saved;
    setSaved(!wasSaved);
    toggleSavedMutation.mutate(
      { ...listing, saved: wasSaved },
      { onError: () => setSaved(wasSaved) },
    );
  };

  useEffect(() => {
    if (listing) setSaved(listing.saved);
  }, [listing]);

  const seller = listing?.seller;
  const chat = useMemo(() => listing && seller ? {
    listingId: listing.id,
    partnerId: seller.id,
    partner: sellerToContact(seller),
    listingTitle: listing.title,
    listingPrice: listing.price,
    listingIsFree: listing.isFree,
    listingIsTrade: listing.isTrade,
    listingThumbUrl: listing.thumbUrls[0],
  } : undefined, [listing, seller]);

  // Returning from auth without a session abandons the pending action.
  useEffect(() => {
    if (isGuest) return navigation.addListener?.('focus', () => rememberListing(null));
  }, [isGuest, navigation, rememberListing]);

  useEffect(() => {
    if (!user || !resumeMessage || isLoading || isError || !navigation.isFocused?.()) return;
    navigation.setParams({ resumeMessage: undefined });
    if (chat && listing?.status === 'active' && !isOwnListing) {
      const draftMessage = resumeMessage === 'offer' ? enquiryMessage(listing) : undefined;
      navigation.navigate('Chat', { ...chat, draftMessage, draftNonce: Date.now() });
    }
  }, [chat, isError, isLoading, isOwnListing, listing, navigation, resumeMessage, user]);

  if (isLoading) {
    return (
      <Screen background="surface">
        <View style={styles.loadingContainer}>
          <ActivityIndicator color={COLORS.primary} size="large" />
        </View>
      </Screen>
    );
  }

  if (isError && listing === undefined) {
    return (
      <Screen background="surface">
        <ErrorState message={errorMessage(loadError, "Something went wrong. Please try again.")} onRetry={() => refetch()} />
      </Screen>
    );
  }

  if (!listing) {
    return (
      <Screen background="surface">
        <EmptyState
          icon="alert-circle-outline"
          title="This listing is no longer available."
          ctaLabel="Go back"
          onCta={() => navigation.goBack()}
        />
      </Screen>
    );
  }

  const sellerInitials = seller ? deriveInitials(seller.name) : '';

  const surface = (title: string) => (e: unknown) =>
    Alert.alert(title, errorMessage(e, 'Please try again.'));

  const handleMarkSold = () => {
    haptics.impact();
    markSold.mutate(listing.id, { onError: surface("Couldn't mark as sold") });
  };
  const handleRelist = () => {
    haptics.impact();
    relist.mutate(listing.id, { onError: surface("Couldn't relist") });
  };
  const handleDelete = () => {
    haptics.tap();
    Alert.alert('Delete listing?', 'This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          deleteListing.mutate(listing.id, {
            onSuccess: () => navigation.goBack(),
            onError: surface("Couldn't delete"),
          }),
      },
    ]);
  };

  const openChat = (draftMessage?: string) => {
    haptics.impact();
    if (!requireAccount('message', () => rememberListing({
      listingId,
      resumeMessage: draftMessage ? 'offer' : 'message',
    })) || !chat) return;
    navigation.navigate('Chat', { ...chat, draftMessage, draftNonce: Date.now() });
  };

  const study = seller && studyLine(seller);
  const sold = listing.status === 'sold';
  const condition = listing.condition === 'Good' || listing.condition === 'Fair'
    ? `${listing.condition} condition` : listing.condition;
  const meta = [sold && 'Sold', condition, listing.postedAgo && `Posted ${listing.postedAgo}`,
    listing.isEdited && 'Edited']
    .filter(Boolean).join(' · ');

  // Cancel the scroll offset for the gallery until the sheet covers it.
  const heroTranslateY = scrollY.interpolate({
    inputRange: [0, heroHeight],
    outputRange: [0, heroHeight],
    extrapolate: 'clamp',
  });
  const sheetAtControls = heroHeight - SIZES.borderRadiusXl - insets.top - 54;
  const barBgOpacity = scrollY.interpolate({
    inputRange: [sheetAtControls, sheetAtControls + 24],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  return (
    <Screen background="surface" statusBar={wide ? 'dark' : 'light'} edges={[]}>
      <BlurTargetView ref={contentRef} style={styles.flex}>
        <Animated.ScrollView
          showsVerticalScrollIndicator={false}
          removeClippedSubviews={false}
          scrollEventThrottle={16}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { y: scrollY } } }],
            { useNativeDriver: true },
          )}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={COLORS.primary}
              colors={[COLORS.primary]}
              progressViewOffset={insets.top}
            />
          }
        >
          <Animated.View style={[
            styles.gallery,
            { height: heroHeight, backgroundColor: listing.imageColor || COLORS.surfaceAlt },
            !reducedMotion && { transform: [{ translateY: heroTranslateY }] },
          ]}>
            {photoCount > 0 ? (
              <Animated.ScrollView
                ref={galleryRef}
                style={{ width: contentWidth }}
                horizontal
                pagingEnabled
                directionalLockEnabled
                showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={onGalleryScroll}
                onLayout={() => moveToPhoto(currentPhoto, false)}
                onMomentumScrollEnd={event => {
                  setPhoto(Math.round(event.nativeEvent.contentOffset.x / contentWidth));
                }}
              >
                {listing.imageUrls.map((uri, i) => (
                  <Pressable
                    key={uri + i}
                    style={{ width: contentWidth, height: heroHeight, overflow: 'hidden' }}
                    onPress={() => {
                      haptics.tap();
                      setViewer({ index: i, visible: true });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`View image ${i + 1} full screen`}
                  >
                    <Animated.View style={[StyleSheet.absoluteFill, !reducedMotion && entrance.photo]}>
                      <RemoteImage
                        uri={uri}
                        placeholder={listing.thumbUrls[i] !== uri ? listing.thumbUrls[i] : undefined}
                        placeholderContentFit="cover"
                        contentFit="cover"
                        transition={reducedMotion ? 0 : DURATION.fast}
                        style={StyleSheet.absoluteFill}
                      />
                    </Animated.View>
                  </Pressable>
                ))}
              </Animated.ScrollView>
            ) : (
              <Ionicons name="image-outline" size={48} color={COLORS.textSecondary} />
            )}
            {photoCount > 1 && (
              <View
                style={styles.counter}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel="Listing photo"
                accessibilityValue={{ min: 1, now: currentPhoto + 1, max: photoCount, text: `${currentPhoto + 1} of ${photoCount}` }}
                accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                onAccessibilityAction={({ nativeEvent }) => {
                  const index = currentPhoto + (nativeEvent.actionName === 'increment' ? 1 : -1);
                  if (index < 0 || index >= photoCount) return;
                  haptics.tap();
                  moveToPhoto(index, !reducedMotion);
                }}
              >
                <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.photoDots}>
                  {listing.imageUrls.map((uri, index) => (
                    <View key={uri + index} style={styles.photoDot} />
                  ))}
                  <Animated.View style={[
                    styles.photoDot,
                    styles.activePhotoDot,
                    { transform: [{ translateX: reducedMotion ? currentPhoto * PHOTO_DOT_STEP : photoProgress }] },
                  ]} />
                </View>
                <Text style={styles.counterText} maxFontSizeMultiplier={1.6}>{currentPhoto + 1} of {photoCount}</Text>
              </View>
            )}
          </Animated.View>

          <View style={styles.sheet}>
            {isOwnListing && (
              <View style={styles.ownerBanner}>
                <Text style={styles.rowTitle}>This is your listing</Text>
              </View>
            )}
            <Animated.View style={!reducedMotion && entrance.summary}>
              <Text style={styles.price} maxFontSizeMultiplier={1.5}>{formatPrice(listing)}</Text>
              <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.5}>{listing.title}</Text>
              <Text style={styles.meta}>{meta}{listing.courseCode ? ` · ${listing.courseCode}` : ""}</Text>
            </Animated.View>
            {!!listing.description?.trim() && <Text style={styles.description}>{listing.description}</Text>}

            {seller ? (
              <PressableScale
                style={[styles.row, !sellerProfile && styles.sellerLoading]}
                onPress={() => {
                  haptics.tap();
                  if (sellerProfile) navigation.navigate('SellerProfile', { seller: sellerProfile, chat });
                }}
                disabled={!sellerProfile}
                scaleTo={0.98}
                accessibilityRole="button"
                accessibilityLabel={`View seller ${seller.name}`}
                accessibilityHint={sellerProfile?.verified ? 'Verified student' : undefined}
                accessibilityState={{ disabled: !sellerProfile }}
              >
                <Avatar url={seller.avatarUrl} initials={sellerInitials} color={COLORS.primarySoft}
                  size={42} textStyle={styles.initials} />
                <View style={styles.flex}>
                  <View style={styles.nameRow}>
                    <Text style={styles.rowTitle}>{seller.name}</Text>
                    {sellerProfile?.verified && (
                      <Ionicons name="checkmark-circle" size={15} color={COLORS.primary} />
                    )}
                  </View>
                  {!!study && <Text style={styles.rowDetail}>{study}</Text>}
                </View>
                <Ionicons name="chevron-forward" size={16} color={COLORS.text} />
              </PressableScale>
            ) : (
              <PressableScale
                style={styles.row}
                onPress={() => {
                  haptics.tap();
                  requireAccount('seller');
                }}
                scaleTo={0.98}
                accessibilityRole="button"
                accessibilityLabel="Sign in to see the seller"
              >
                {({ pressed }) => (
                  <>
                    <View style={styles.rowIcon}>
                      <Ionicons name={pressed ? 'person' : 'person-outline'} size={20} color={COLORS.text} />
                    </View>
                    <Text style={[styles.flex, styles.rowTitle]}>Sign in to see the seller</Text>
                    <Ionicons name="chevron-forward" size={16} color={COLORS.text} />
                  </>
                )}
              </PressableScale>
            )}

            {!!listing.pickup?.trim() && (
              <View style={styles.row}>
                <View style={styles.rowIcon}>
                  <Ionicons name="location-outline" size={20} color={COLORS.text} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.rowTitle}>{listing.pickup}</Text>
                  <Text style={styles.rowDetail}>Campus pickup</Text>
                </View>
              </View>
            )}
            {listing.category && (
              <DiscoveryListings
                title={`More in ${listing.category}`}
                category={listing.category}
                excludeId={listing.id}
                onOpen={item => navigation.push('ListingDetail', { listingId: item.id })}
                onSave={item => {
                  if (requireAccount('save')) toggleSavedMutation.mutate(item);
                }}
              />
            )}
          </View>
        </Animated.ScrollView>
      </BlurTargetView>

      <View style={[styles.topBar, { paddingTop: insets.top + 4 }]} pointerEvents="box-none">
        <Animated.View pointerEvents="none" style={[styles.topBarBg, { opacity: barBgOpacity }]} />
        {/* On a wide window the status bar also spans the white page margins. */}
        <LinearGradient
          pointerEvents="none"
          colors={wide ? ['#FFFFFFAA', '#FFFFFF80', '#FFFFFF00'] : ['#00000080', '#00000066', '#00000000']}
          locations={[0, 0.45, 1]}
          style={[styles.statusShade, { height: insets.top + 76 }]}
        />
        <BlurView tint="light" intensity={28} style={styles.controls}
          blurMethod="dimezisBlurViewSdk31Plus" blurTarget={contentRef}>
          <View pointerEvents="none" style={styles.controlTint} />
          <PressableScale style={styles.iconBtn} onPress={() => navigation.goBack()}
            accessibilityRole="button" accessibilityLabel="Go back">
            <Ionicons name="chevron-back" size={21} color={COLORS.text} />
          </PressableScale>
        </BlurView>
        <BlurView tint="light" intensity={28} style={styles.controls}
          blurMethod="dimezisBlurViewSdk31Plus" blurTarget={contentRef}>
          <View pointerEvents="none" style={styles.controlTint} />
          <PressableScale
            style={styles.iconBtn}
            onPress={async () => {
              haptics.tap();
              try {
                await Share.share({ message: `${shareMessage(listing)}\n${listingShareUrl(listing.id)}` });
              } catch {
                // The system share sheet can be dismissed without sharing.
              }
            }}
            accessibilityRole="button"
            accessibilityLabel="Share listing"
          >
            {({ pressed }) => (
              <Ionicons name={pressed ? 'share' : 'share-outline'} size={21} color={COLORS.text} />
            )}
          </PressableScale>
          {!isOwnListing && (
            <>
              <PressableScale
                style={styles.iconBtn}
                onPress={handleToggleSave}
                accessibilityRole="button"
                accessibilityLabel={saved ? 'Remove from saved' : 'Save listing'}
                accessibilityState={{ selected: saved }}
              >
                {({ pressed }) => (
                  <AnimatedIconToggle
                    active={saved}
                    activeName="heart"
                    inactiveName={pressed ? 'heart' : 'heart-outline'}
                    activeColor={COLORS.like}
                    inactiveColor={COLORS.text}
                    size={21}
                  />
                )}
              </PressableScale>
              <PressableScale
                style={styles.iconBtn}
                onPress={() => {
                  haptics.tap();
                  if (requireAccount('report')) setReportVisible(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Report or block"
              >
                <Ionicons name="ellipsis-horizontal" size={21} color={COLORS.text} />
              </PressableScale>
            </>
          )}
        </BlurView>
      </View>

      <View style={[styles.actionBar, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Animated.View style={[styles.actionRow, !reducedMotion && entrance.actions]}>
          {isOwnListing ? (
            <>
              <PressableScale
                style={[styles.action, styles.primary]}
                onPress={() => {
                  haptics.tap();
                  navigation.navigate('EditListing', { listingId: listing.id });
                }}
                accessibilityLabel="Edit listing"
                accessibilityRole="button"
              >
                <Text style={[styles.actionText, styles.primaryText]} maxFontSizeMultiplier={1.6}>Edit</Text>
              </PressableScale>
              <PressableScale
                style={styles.action}
                onPress={sold ? handleRelist : handleMarkSold}
                accessibilityLabel={sold ? 'Relist' : 'Mark as sold'}
                accessibilityRole="button"
              >
                <Text style={styles.actionText} maxFontSizeMultiplier={1.6}>{sold ? 'Relist' : 'Mark sold'}</Text>
              </PressableScale>
              <PressableScale
                style={styles.iconBtn}
                onPress={handleDelete}
                accessibilityLabel="Delete listing"
                accessibilityRole="button"
              >
                {({ pressed }) => (
                  <Ionicons name={pressed ? 'trash' : 'trash-outline'} size={21} color={COLORS.error} />
                )}
              </PressableScale>
            </>
          ) : (
            <>
              {acceptsOffers(listing) && (
                <PressableScale
                  style={styles.action}
                  onPress={() => openChat(enquiryMessage(listing))}
                  accessibilityRole="button"
                  accessibilityLabel="Make an offer by message"
                >
                  <Text style={styles.actionText} maxFontSizeMultiplier={1.6}>Make offer</Text>
                </PressableScale>
              )}
              <PressableScale
                style={[styles.action, styles.primary]}
                accessibilityRole="button"
                accessibilityLabel="Message seller"
                onPress={() => openChat()}
              >
                <Text style={[styles.actionText, styles.primaryText]} maxFontSizeMultiplier={1.6}>Message</Text>
              </PressableScale>
            </>
          )}
        </Animated.View>
      </View>
      {seller && (
        <ReportModal
          visible={reportVisible}
          target="listing"
          targetName={listing.title}
          onClose={() => setReportVisible(false)}
          onSubmit={(reason, note) =>
            createReport.mutateAsync({
              targetType: 'listing',
              targetListingId: listing.id,
              targetUserId: seller.id,
              reason,
              note,
            })
          }
          // A listing is the most likely place to meet a bad actor, so the block
          // lives here too rather than only on the seller's profile. Withheld on
          // your own listing: blocks_no_self (0001) rejects it at the database,
          // and ReportModal only shows the affordance when a handler exists.
          onBlock={
            isOwnListing ? undefined : () => blockUser.mutateAsync(seller.id)
          }
          // targetName is the listing; the block applies to whoever posted it.
          blockName={seller.name}
          // The listing is RLS-hidden from the moment the block lands.
          onBlocked={() => navigation.goBack()}
        />
      )}
      <ImageViewerModal
        visible={viewer.visible}
        imageUrls={listing.imageUrls}
        initialIndex={viewer.index}
        onClose={index => {
          moveToPhoto(index, false);
          setViewer(current => ({ ...current, visible: false }));
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  gallery: { backgroundColor: COLORS.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  counter: {
    position: 'absolute', right: 16, bottom: 44, paddingVertical: 3, paddingHorizontal: 10,
    borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.55)',
    flexDirection: 'row', alignItems: 'center', gap: 7,
  },
  photoDots: { flexDirection: 'row', gap: PHOTO_DOT_STEP - PHOTO_DOT_SIZE },
  photoDot: { width: PHOTO_DOT_SIZE, height: PHOTO_DOT_SIZE, borderRadius: PHOTO_DOT_SIZE / 2, backgroundColor: '#FFFFFF66' },
  activePhotoDot: { position: 'absolute', left: 0, backgroundColor: COLORS.white },
  counterText: { color: COLORS.white, fontSize: SIZES.sm, lineHeight: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  sheet: {
    zIndex: 1, marginTop: -SIZES.borderRadiusXl, minHeight: 384,
    borderTopLeftRadius: SIZES.borderRadiusXl, borderTopRightRadius: SIZES.borderRadiusXl,
    backgroundColor: COLORS.white, paddingHorizontal: 16, paddingTop: 24, paddingBottom: 34,
  },
  ownerBanner: { marginBottom: 16 },
  price: { fontFamily: FONTS.extraBold, fontSize: 30, letterSpacing: -0.9, color: COLORS.text },
  title: {
    fontFamily: FONTS.semibold, fontSize: 21, letterSpacing: -0.35, color: COLORS.text, marginTop: 3,
  },
  meta: { marginTop: 4, marginBottom: 16, fontSize: SIZES.md, lineHeight: 18, color: COLORS.textMuted },
  description: { fontSize: SIZES.base, lineHeight: 22, color: COLORS.textSecondary, marginBottom: 18 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 13,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.separator,
  },
  rowIcon: {
    height: 42, width: 42, borderRadius: 15, backgroundColor: COLORS.primaryTint,
    justifyContent: 'center', alignItems: 'center',
  },
  sellerLoading: { opacity: 0.65 },
  initials: { fontFamily: FONTS.bold, fontSize: SIZES.base, color: COLORS.primary },
  flex: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  rowTitle: { flexShrink: 1, color: COLORS.text, fontFamily: FONTS.semibold, fontSize: SIZES.base, lineHeight: 20 },
  rowDetail: { color: COLORS.textMuted, fontSize: SIZES.md, lineHeight: 18 },
  topBar: {
    position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 16, paddingBottom: 8,
    flexDirection: 'row', justifyContent: 'space-between',
  },
  topBarBg: { ...StyleSheet.absoluteFill, backgroundColor: COLORS.white },
  statusShade: { position: 'absolute', top: 0, left: 0, right: 0 },
  controls: {
    flexDirection: 'row', overflow: 'hidden', borderRadius: 23,
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.7)',
  },
  controlTint: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(255,255,255,0.66)' },
  iconBtn: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  actionBar: {
    paddingHorizontal: 16, paddingTop: 12, backgroundColor: COLORS.white,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.separator,
  },
  actionRow: { flexDirection: 'row', gap: 10 },
  action: {
    flex: 1, minHeight: 48, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.surfaceAlt,
  },
  actionText: { fontFamily: FONTS.semibold, fontSize: SIZES.base, color: COLORS.text, textAlign: 'center' },
  primary: { backgroundColor: COLORS.primary },
  primaryText: { color: COLORS.white },
});
