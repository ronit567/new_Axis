import { useState } from 'react';
import { errorMessage } from '../lib/errors';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { COLORS, SIZES, FONTS, SHADOWS } from '../constants/theme';
import { RootStackParamList } from '../types';
import PressableScale from '../components/PressableScale';
import PhotoPicker from '../components/listing/PhotoPicker';
import PhotoCropModal from '../components/listing/PhotoCropModal';
import TitleField from '../components/listing/TitleField';
import CategoryDropdown from '../components/listing/CategoryDropdown';
import ConditionSelector from '../components/listing/ConditionSelector';
import DescriptionField from '../components/listing/DescriptionField';
import PriceToggles from '../components/listing/PriceToggles';
import PickupPicker from '../components/listing/PickupPicker';
import { useDraftForm, useListingDraft, type LoadedDraft } from '../hooks/useListingDraft';
import ErrorState from '../components/ErrorState';
import { MAX_PHOTOS } from '../components/listing/useListingForm';
import { haptics } from '../lib/haptics';
import { useCreateListing } from '../hooks/useListings';
import ScreenHeader from '../components/layout/ScreenHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'CreateListing'>;

export default function CreateListingScreen({ navigation }: Props) {
  const { draft, error, retry } = useListingDraft();
  if (!draft) return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScreenHeader
        title="New listing"
        onBack={() => navigation.goBack()}
        backIcon="close"
        backAccessibilityLabel="Close"
        bordered
      />
      {error ? <ErrorState message={error} onRetry={retry} /> : <ActivityIndicator />}
    </SafeAreaView>
  );
  return <CreateForm key={draft.id} navigation={navigation} draft={draft} reload={retry} />;
}

function CreateForm({ navigation, draft, reload }: Pick<Props, 'navigation'> & { draft: LoadedDraft; reload: () => void }) {
  const { form, busy, done, fields, error, edited } = useDraftForm(draft);
  const createListing = useCreateListing();
  const [posting, setPosting] = useState(false);

  const handlePost = async () => {
    if (form.parsedPrice == null || !form.canPost || busy.current) return;
    busy.current = true;
    setPosting(true);
    Keyboard.dismiss();
    haptics.impact();
    try {
      if (await draft.alreadyPosted()) {
        await draft.startFresh(edited ? fields : undefined);
        done.current = true;
        reload();
        Alert.alert('Already posted', edited
          ? 'Your earlier listing is live. Check this new draft before posting it separately.'
          : 'Your earlier listing is live. You can edit it in My listings.');
        return;
      }
      const photos = await draft.save(fields);
      await createListing.mutateAsync({
        listingId: draft.id,
        title: form.title.trim(),
        description: form.description.trim(),
        price: form.parsedPrice,
        is_free: form.isFree,
        is_trade: form.isTrade,
        condition: form.condition as 'Like new' | 'Good' | 'Fair',
        category: form.category,
        pickup: form.pickup.trim(),
        photos,
      });
      await draft.clear();
      done.current = true;
      navigation.goBack();
    } catch (error) {
      Alert.alert(
        "Couldn't post listing",
        errorMessage(error, 'Something went wrong. Please try again.'),
      );
    } finally {
      if (!done.current) {
        busy.current = false;
        setPosting(false);
      }
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar style="dark" />
      <ScreenHeader
        title="New listing"
        onBack={() => navigation.goBack()}
        backIcon="close"
        backAccessibilityLabel="Close"
        bordered
      />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          accessibilityElementsHidden={posting}
          importantForAccessibility={posting ? 'no-hide-descendants' : 'auto'}
          pointerEvents={posting ? 'none' : 'auto'}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.photoSection}>
            <Text style={[styles.sectionHeading, styles.photoSectionHeading]}>Photos</Text>
            <PhotoPicker
              photos={form.photos}
              onAdd={form.handleAddPhoto}
              onRemove={form.handleRemovePhoto}
              onCrop={form.handleCropPhoto}
              onReorder={form.setPhotos}
              maxPhotos={MAX_PHOTOS}
            />
          </View>

          <View style={[styles.section, styles.sectionDivider]}>
            <Text style={styles.sectionHeading}>Listing details</Text>

            <Text style={styles.fieldLabel}>Title</Text>
            <View style={styles.field}>
              <TitleField editable={!posting} value={form.title} onChange={form.setTitle} />
            </View>

            <Text style={styles.fieldLabel}>Description</Text>
            <View style={styles.field}>
              <DescriptionField editable={!posting} value={form.description} onChange={form.setDescription} />
            </View>

            <Text style={styles.fieldLabel}>Category</Text>
            <CategoryDropdown value={form.category} onChange={form.setCategory} />
          </View>

          <View style={[styles.section, styles.sectionDivider]}>
            <Text style={styles.sectionHeading}>Price &amp; pickup</Text>

            <Text style={styles.fieldLabel}>Price</Text>
            <View style={styles.field}>
              <PriceToggles
                editable={!posting}
                price={form.price}
                onPriceChange={form.setPrice}
                isFree={form.isFree}
                onToggleFree={form.handleFree}
                isTrade={form.isTrade}
                onToggleTrade={form.handleTrade}
              />
            </View>

            <Text style={styles.fieldLabel}>Condition</Text>
            <View style={styles.field}>
              <ConditionSelector value={form.condition} onChange={form.setCondition} />
            </View>

            <Text style={styles.fieldLabel}>Pickup spot</Text>
            <PickupPicker editable={!posting} value={form.pickup} onChange={form.setPickup} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <PhotoCropModal
        visible={form.cropPhoto !== null}
        photo={form.cropPhoto}
        onDone={form.handleCropDone}
        onCancel={form.handleCropCancel}
      />

      <View style={styles.footer}>
        {error && <Text style={{ color: COLORS.error }}>Draft not saved. {error}</Text>}
        <PressableScale
          style={[styles.postBtn, !form.canPost ? styles.postBtnDisabled : null]}
          onPress={handlePost}
          disabled={!form.canPost || posting}
          accessibilityLabel="Post listing"
          accessibilityRole="button"
          accessibilityState={{ disabled: !form.canPost || posting }}
        >
          <Text style={styles.postBtnText}>
            {posting ? 'Posting…' : 'Post listing'}
          </Text>
        </PressableScale>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.white,
  },
  body: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 140,
  },
  section: {
    marginBottom: 24,
  },
  // Escapes the ScrollView's horizontal padding so the photo carousel runs
  // full-bleed edge-to-edge; the heading re-adds it just for itself.
  photoSection: {
    marginHorizontal: -20,
    marginBottom: 24,
  },
  photoSectionHeading: {
    paddingHorizontal: 20,
  },
  sectionDivider: {
    paddingTop: 24,
    borderTopWidth: 1,
    borderTopColor: COLORS.divider,
  },
  sectionHeading: {
    fontSize: SIZES.lg,
    fontFamily: FONTS.bold,
    color: COLORS.text,
    marginBottom: 6,
  },
  fieldLabel: {
    fontSize: SIZES.sm,
    fontFamily: FONTS.semibold,
    color: COLORS.textSecondary,
    marginBottom: 8,
  },
  field: {
    marginBottom: 20,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    paddingBottom: 36,
    paddingTop: 12,
    backgroundColor: COLORS.white,
    borderTopWidth: 1,
    borderTopColor: COLORS.divider,
  },
  postBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: SIZES.borderRadius,
    height: SIZES.buttonHeight,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOWS.brand,
  },
  postBtnDisabled: {
    backgroundColor: '#C4B2E0',
    shadowOpacity: 0,
    elevation: 0,
  },
  postBtnText: {
    color: COLORS.white,
    fontSize: SIZES.base,
    fontFamily: FONTS.bold,
  },
});
