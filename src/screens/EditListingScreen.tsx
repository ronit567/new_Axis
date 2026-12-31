import { errorMessage } from '../lib/errors';
import { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Screen from '../components/layout/Screen';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import { Listing, ListingEditRequest, RootStackParamList } from '../types';
import ErrorState from '../components/ErrorState';
import PrimaryButton from '../components/PrimaryButton';
import ListingFields from '../components/listing/ListingFields';
import { fieldStyles } from '../components/listing/fieldStyles';
import HeaderIconButton from '../components/layout/HeaderIconButton';
import { useListingForm, DEFAULT_CONDITION } from '../components/listing/useListingForm';
import { haptics } from '../lib/haptics';
import { useEditClose } from '../hooks/useListingDraft';
import { useListing } from '../hooks/useListings';
import {
  useListingEngagement,
  usePendingEditRequest,
  useUpdateListing,
  useCreateEditRequest,
  resolveListingPhotos,
  type ResolvedListingPhotos,
  photosChanged,
} from '../hooks/useListingEdits';
import type { UpdateListingInput } from '../repositories/ListingRepository';
import { useAuth } from '../context/AuthContext';
import ScreenHeader from '../components/layout/ScreenHeader';
import Card from '../components/layout/Card';

type Props = NativeStackScreenProps<RootStackParamList, 'EditListing'>;

export default function EditListingScreen({ navigation, route }: Props) {
  const { listingId } = route.params;
  const { data: listing, isLoading, refetch } = useListing(listingId);
  const { data: engaged } = useListingEngagement(listingId);
  const { data: pendingRequest } = usePendingEditRequest(listingId);

  if (isLoading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator color={COLORS.primary} size="large" />
        </View>
      </SafeAreaView>
    );
  }

  if (!listing) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <ErrorState message="Something went wrong. Please try again." onRetry={() => refetch()} />
      </SafeAreaView>
    );
  }

  return (
    <EditListingForm
      navigation={navigation}
      listing={listing}
      // Best-effort: while the engagement check is still loading, treat the
      // listing as unengaged (the same posture as a fresh listing with no
      // interest yet) — this is UX-only, guard_engaged_listing_edit (0021) is
      // the real authority and a stale/optimistic read here is caught by the
      // race fallback in handleSave.
      engaged={!!engaged}
      pendingRequest={pendingRequest ?? null}
    />
  );
}

function EditListingForm({
  navigation,
  listing,
  engaged,
  pendingRequest,
}: {
  navigation: Props['navigation'];
  listing: Listing;
  engaged: boolean;
  pendingRequest: ListingEditRequest | null;
}) {
  const { user } = useAuth();
  const updateListing = useUpdateListing();
  const createEditRequest = useCreateEditRequest();
  const [saving, setSaving] = useState(false);

  // Never seed (or submit) the mapper's 'N/A' sentinel for a listing whose DB
  // condition is null — fall back to the same default the picker uses.
  const originalCondition = listing.condition === 'N/A' ? DEFAULT_CONDITION : listing.condition;

  const form = useListingForm({
    title: listing.title,
    description: listing.description,
    courseCode: listing.courseCode ?? undefined,
    category: listing.category,
    condition: originalCondition,
    price: listing.isFree ? '' : String(listing.price),
    isFree: listing.isFree,
    isTrade: listing.isTrade,
    pickup: listing.pickup,
    photos: listing.imageUrls.map((url, i) => ({
      uri: url,
      mimeType: null,
      isLocal: false,
      thumbUri: listing.thumbUrls[i],
    })),
  }, listing.courseCode !== undefined);

  const closeAfterSave = useEditClose(form, saving);

  // A pending request already covers the scam-vector fields — resubmitting
  // while one is outstanding would just pile up duplicate requests, so those
  // fields stay locked the same as when the listing is actively engaged.
  const scamLocked = engaged || !!pendingRequest;

  const handleLockedPress = () => {
    haptics.tap();
    Alert.alert(
      'Requires review',
      pendingRequest
        ? "You already have changes pending review for this listing's photos, title, category, or condition."
        : "This listing has buyer interest (a save or a message), so changes to its photos, title, category, or condition go through a quick review before they go live.",
    );
  };

  const handleSave = async () => {
    if (form.parsedPrice == null || saving || !form.detailsValid || !form.priceValid) return;
    if (!user) return;
    haptics.impact();
    setSaving(true);

    const priceNum = form.parsedPrice;
    const lowRiskPatch: Partial<Omit<UpdateListingInput, 'image_urls' | 'thumb_urls'>> = {};
    if (priceNum !== listing.price) lowRiskPatch.price = priceNum;
    if (form.description.trim() !== listing.description) {
      lowRiskPatch.description = form.description.trim();
    }
    if (form.showCourseCode && form.normalizedCourseCode !== (listing.courseCode ?? null)) {
      lowRiskPatch.course_code = form.normalizedCourseCode;
    }
    if (form.isFree !== listing.isFree) lowRiskPatch.is_free = form.isFree;
    if (form.isTrade !== listing.isTrade) lowRiskPatch.is_trade = form.isTrade;
    if (form.pickup.trim() !== listing.pickup) lowRiskPatch.pickup = form.pickup.trim();

    const titleChanged = form.title.trim() !== listing.title;
    const categoryChanged = form.category !== listing.category;
    const conditionChanged = form.condition !== originalCondition;
    const photosDidChange = photosChanged(form.photos, listing.imageUrls);
    const scamFieldsChanged = titleChanged || categoryChanged || conditionChanged || photosDidChange;

    let lowRiskSaved = false;
    let resolvedPhotos: ResolvedListingPhotos | undefined;

    try {
      // Low-risk fields are never guarded — write them unconditionally first,
      // independent of whatever happens with the scam-vector fields below.
      if (Object.keys(lowRiskPatch).length > 0) {
        await updateListing.mutateAsync({ listingId: listing.id, patch: lowRiskPatch });
        lowRiskSaved = true;
      }

      if (!scamFieldsChanged) {
        closeAfterSave();
        return;
      }

      // Resolved once, up front, so both the direct-update attempt and the
      // race-fallback edit-request reuse the same uploaded URLs instead of
      // uploading the photo set twice.
      resolvedPhotos = photosDidChange
        ? await resolveListingPhotos(user.id, listing.id, form.photos)
        : undefined;

      const scamPatch: Partial<Omit<UpdateListingInput, 'image_urls' | 'thumb_urls'>> = {};
      if (titleChanged) scamPatch.title = form.title.trim();
      if (categoryChanged) scamPatch.category = form.category;
      if (conditionChanged) scamPatch.condition = form.condition as 'Like new' | 'Good' | 'Fair';

      if (!scamLocked) {
        try {
          await updateListing.mutateAsync({
            listingId: listing.id,
            previousPhotos: [...listing.imageUrls, ...listing.thumbUrls],
            patch: {
              ...scamPatch,
              ...(resolvedPhotos
                ? { image_urls: resolvedPhotos.imageUrls, thumb_urls: resolvedPhotos.thumbUrls }
                : {}),
            },
          });
          closeAfterSave();
          return;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          // Race: the listing picked up engagement between our (UX-only)
          // check and this write landing — the server-side guard is the real
          // authority and just rejected it. Fall through to filing a review
          // request instead of surfacing a dead-end error.
          if (!message.includes('listing_edit_requires_review')) throw error;
        }
      }

      await createEditRequest.mutateAsync({
        listingId: listing.id,
        title: titleChanged ? form.title.trim() : undefined,
        category: categoryChanged ? form.category : undefined,
        condition: conditionChanged ? form.condition : undefined,
        imageUrls: resolvedPhotos?.imageUrls,
        thumbUrls: resolvedPhotos?.thumbUrls,
      });
      Alert.alert(
        'Submitted for review',
        "This listing's photo, title, category, or condition changes are pending review before they go live.",
      );
      closeAfterSave();
    } catch (error) {
      await resolvedPhotos?.rollbackRejected(error);
      if (lowRiskSaved) {
        Alert.alert(
          'Some changes saved',
          `Your other changes were saved, but the changes that need review couldn't be submitted. ${errorMessage(error)}`,
        );
      } else {
        Alert.alert(
          "Couldn't save changes",
          errorMessage(error, 'Something went wrong. Please try again.'),
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const canSave = form.detailsValid && form.priceValid && !saving;

  return (
    <Screen background="surface" edges={['top', 'bottom']}>
      <ScreenHeader
        variant="large"
        title="Edit listing"
        trailing={
          <HeaderIconButton plain icon="close" size={26} color={COLORS.text}
            accessibilityLabel="Close" onPress={() => navigation.goBack()} />
        }
      />

      {pendingRequest && (
        <View style={styles.pendingBannerWrap}>
          <Card style={styles.pendingBanner}>
            <View style={styles.pendingIconTile}>
              <Ionicons name="time-outline" size={18} color={COLORS.primary} />
            </View>
            <View style={styles.pendingBannerInfo}>
              <Text style={styles.pendingBannerTitle}>Pending review</Text>
              <Text style={styles.pendingBannerText}>
                Changes to photos, title, category, or condition are pending review.
              </Text>
            </View>
          </Card>
        </View>
      )}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ListingFields form={form} posting={saving} editing locked={scamLocked} onLockedPress={handleLockedPress} />
        <View style={fieldStyles.footer}>
          <PrimaryButton
            title={saving ? 'Saving…' : 'Save changes'}
            onPress={handleSave}
            disabled={!canSave}
            loading={saving}
          />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.white,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingBannerWrap: {
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  // Was borderRadiusLg (20) while every other white card surface sits on 12.
  // Card owns the shape now, so what is left here is layout.
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
  },
  pendingIconTile: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingBannerInfo: {
    flex: 1,
  },
  pendingBannerTitle: {
    fontSize: SIZES.md,
    fontFamily: FONTS.semibold,
    color: COLORS.text,
    marginBottom: 2,
  },
  pendingBannerText: {
    fontSize: SIZES.sm,
    color: COLORS.textMuted,
  },
});
