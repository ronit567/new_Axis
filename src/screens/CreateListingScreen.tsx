import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ListingRepository } from '../repositories/ListingRepository';
import { DisplayError, errorMessage } from '../lib/errors';
import { useReleaseControls } from '../components/ReleaseControlsGate';
import { postingPauseReason } from '../lib/releaseControls';
import {
  View,
  Text,
  StyleSheet,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import Screen from '../components/layout/Screen';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { COLORS } from '../constants/theme';
import { RootStackParamList } from '../types';
import PrimaryButton from '../components/PrimaryButton';
import HeaderIconButton from '../components/layout/HeaderIconButton';
import ListingFields from '../components/listing/ListingFields';
import { fieldStyles } from '../components/listing/fieldStyles';
import PhotoCropModal from '../components/listing/PhotoCropModal';
import { useDraftForm, useListingDraft, notifyPosted, type LoadedDraft } from '../hooks/useListingDraft';
import ErrorState from '../components/ErrorState';
import { useCreateListing } from '../hooks/useListings';
import ScreenHeader from '../components/layout/ScreenHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'CreateListing'>;

export default function CreateListingScreen({ navigation }: Props) {
  const { draft, error, retry } = useListingDraft();
  return (
    <Screen background="surface" edges={['top', 'bottom']}>
      <ScreenHeader
        variant="large"
        title="Post a listing"
        trailing={
          <HeaderIconButton plain icon="close" size={26} color={COLORS.text}
            accessibilityLabel="Close" onPress={() => navigation.goBack()} />
        }
      />
      {draft ? (
        <CreateForm key={draft.id} navigation={navigation} draft={draft} reload={retry} />
      ) : error ? (
        <ErrorState message={error} onRetry={retry} />
      ) : <ActivityIndicator />}
    </Screen>
  );
}

function CreateForm({ navigation, draft, reload }: Pick<Props, 'navigation'> & { draft: LoadedDraft; reload: () => void }) {
  const { data: supportsCourseCode = false, isPending: checkingCourseSupport } = useQuery({
    queryKey: ['supportsCourseCode'],
    queryFn: ListingRepository.supportsCourseCode,
  });
  const { form, busy, done, fields, error, discarding } = useDraftForm(draft, supportsCourseCode);
  const createListing = useCreateListing();
  const controls = useReleaseControls();
  const [posting, setPosting] = useState(false);
  const hasDraftCourse = form.category === 'Textbooks' && !!form.courseCode.trim();
  const checkingDraftCourse = hasDraftCourse && checkingCourseSupport;

  const handlePost = async () => {
    if (form.parsedPrice == null || !form.canPost || checkingDraftCourse || busy.current) return;
    busy.current = true;
    setPosting(true);
    Keyboard.dismiss();
    try {
      // Compare this attempt's checkpoint, including the durable photo paths.
      const photos = await draft.save(fields);
      const posted = await draft.alreadyPosted({ ...fields, photos });
      if (posted) {
        const keep = posted.changed;
        await draft.startFresh(keep ? fields : undefined);
        done.current = true;
        reload();
        notifyPosted(keep);
        return;
      }
      const pauseReason = postingPauseReason(controls, form.category);
      if (pauseReason) throw new DisplayError(pauseReason);
      await createListing.mutateAsync({
        listingId: draft.id,
        title: form.title.trim(),
        description: form.description.trim(),
        price: form.parsedPrice,
        is_free: form.isFree,
        is_trade: form.isTrade,
        condition: form.condition as 'Like new' | 'Good' | 'Fair',
        category: form.category,
        ...(form.showCourseCode ? { course_code: form.normalizedCourseCode } : {}),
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
    <KeyboardAvoidingView
      style={styles.form}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ListingFields form={form} posting={posting || discarding} />
      <View style={fieldStyles.footer}>
        {error && <Text style={styles.error}>Draft not saved. {error}</Text>}
        {hasDraftCourse && !checkingDraftCourse && !supportsCourseCode && (
          <Text style={styles.error}>Course codes are unavailable. You can still post the textbook.</Text>
        )}
        <PrimaryButton
          title="Post listing"
          onPress={handlePost}
          disabled={!form.canPost || checkingDraftCourse || discarding}
          loading={posting}
        />
      </View>
      <PhotoCropModal
        visible={form.cropPhoto !== null}
        photo={form.cropPhoto}
        onDone={form.handleCropDone}
        onCancel={form.handleCropCancel}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  form: { flex: 1 },
  error: { color: COLORS.error, marginBottom: 8 },
});
