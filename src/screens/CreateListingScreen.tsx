import { useState } from 'react';
import { errorMessage } from '../lib/errors';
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
import PhotoCropModal from '../components/listing/PhotoCropModal';
import { useDraftForm, useListingDraft, type LoadedDraft } from '../hooks/useListingDraft';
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
          <HeaderIconButton plain icon="close" size={26} color={COLORS.ink}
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
  const { form, busy, done, fields, error, edited } = useDraftForm(draft);
  const createListing = useCreateListing();
  const [posting, setPosting] = useState(false);

  const handlePost = async () => {
    if (form.parsedPrice == null || !form.canPost || busy.current) return;
    busy.current = true;
    setPosting(true);
    Keyboard.dismiss();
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
    <KeyboardAvoidingView
      style={styles.form}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ListingFields form={form} posting={posting} />
      <View style={styles.footer}>
        {error && <Text style={styles.error}>Draft not saved. {error}</Text>}
        <PrimaryButton
          title="Post listing"
          onPress={handlePost}
          disabled={!form.canPost}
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
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: COLORS.white,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  error: { color: COLORS.error, marginBottom: 8 },
});
