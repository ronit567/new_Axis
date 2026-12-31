import { errorMessage } from '../lib/errors';
import { useState } from 'react';
import {
  View,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Screen from '../components/layout/Screen';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { COLORS } from '../constants/theme';
import { Listing, RootStackParamList } from '../types';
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
  useUpdateListing,
  resolveListingPhotos,
  type ResolvedListingPhotos,
  photosChanged,
} from '../hooks/useListingEdits';
import type { UpdateListingInput } from '../repositories/ListingRepository';
import { useAuth } from '../context/AuthContext';
import ScreenHeader from '../components/layout/ScreenHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'EditListing'>;

export default function EditListingScreen({ navigation, route }: Props) {
  const { listingId } = route.params;
  const { data: listing, isLoading, refetch } = useListing(listingId);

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

  return <EditListingForm navigation={navigation} listing={listing} />;
}

function EditListingForm({ navigation, listing }: { navigation: Props['navigation']; listing: Listing }) {
  const { user } = useAuth();
  const updateListing = useUpdateListing();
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

  const handleSave = async () => {
    if (form.parsedPrice == null || saving || !form.detailsValid || !form.priceValid) return;
    if (!user) return;
    haptics.impact();
    setSaving(true);

    const priceNum = form.parsedPrice;
    const patch: Partial<UpdateListingInput> = {};
    if (priceNum !== listing.price) patch.price = priceNum;
    if (form.description.trim() !== listing.description) patch.description = form.description.trim();
    if (form.showCourseCode && form.normalizedCourseCode !== (listing.courseCode ?? null)) {
      patch.course_code = form.normalizedCourseCode;
    }
    if (form.isFree !== listing.isFree) patch.is_free = form.isFree;
    if (form.isTrade !== listing.isTrade) patch.is_trade = form.isTrade;
    if (form.pickup.trim() !== listing.pickup) patch.pickup = form.pickup.trim();
    if (form.title.trim() !== listing.title) patch.title = form.title.trim();
    if (form.category !== listing.category) patch.category = form.category;
    if (form.condition !== originalCondition) {
      patch.condition = form.condition as 'Like new' | 'Good' | 'Fair';
    }

    let resolvedPhotos: ResolvedListingPhotos | undefined;
    try {
      if (photosChanged(form.photos, listing.imageUrls)) {
        resolvedPhotos = await resolveListingPhotos(user.id, listing.id, form.photos);
        patch.image_urls = resolvedPhotos.imageUrls;
        patch.thumb_urls = resolvedPhotos.thumbUrls;
      }
      // One write, so an edit is live as a whole or not at all.
      if (Object.keys(patch).length > 0) {
        await updateListing.mutateAsync({
          listingId: listing.id,
          patch,
          ...(resolvedPhotos && { previousPhotos: [...listing.imageUrls, ...listing.thumbUrls] }),
        });
      }
      closeAfterSave();
    } catch (error) {
      await resolvedPhotos?.rollbackRejected(error);
      Alert.alert(
        "Couldn't save changes",
        errorMessage(error, 'Something went wrong. Please try again.'),
      );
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

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ListingFields form={form} posting={saving} editing />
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
});
