import { errorMessage } from '../lib/errors';
import ErrorState from '../components/ErrorState';
import { LIMITS } from '../constants/limits';
import { useRef, useState } from 'react';
import {
  View,
  TextInput,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as ImagePicker from 'expo-image-picker';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import { fieldStyles } from '../components/listing/fieldStyles';
import { COLORS } from '../constants/theme';
import { RootStackParamList, SellerProfile, YearOfStudy } from '../types';
import ProfileFields from '../components/ProfileFields';
import InputField from '../components/InputField';
import PrimaryButton from '../components/PrimaryButton';
import { haptics } from '../lib/haptics';
import { useCurrentProfile, useUpsertProfile } from '../hooks/useProfile';
import { LocalPhoto } from '../repositories/StorageRepository';

type Props = NativeStackScreenProps<RootStackParamList, 'EditProfile'>;

export default function EditProfileScreen({ navigation }: Props) {
  const { data: profile, isLoading, isError, error, refetch } = useCurrentProfile();

  if (isError && !profile) {
    return (
      <Screen background="surface">
        <ScreenHeader title="Edit profile" onBack={() => navigation.goBack()} variant="large" />
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      </Screen>
    );
  }
  if (isLoading || !profile) {
    return (
      <Screen background="surface">
        <ScreenHeader title="Edit profile" onBack={() => navigation.goBack()} variant="large" />
        <View style={styles.loadingContainer}>
          <ActivityIndicator color={COLORS.primary} />
        </View>
      </Screen>
    );
  }

  return <EditProfileForm navigation={navigation} profile={profile} />;
}

function EditProfileForm({
  navigation,
  profile,
}: {
  navigation: Props['navigation'];
  profile: SellerProfile;
}) {
  const upsertProfile = useUpsertProfile();
  const [name, setName] = useState(profile.name);
  const [program, setProgram] = useState(profile.program || 'Ivey HBA');
  const [year, setYear] = useState<YearOfStudy>(profile.year);
  const [bio, setBio] = useState(profile.bio);
  const [pickupArea, setPickupArea] = useState(profile.location);
  // A freshly-picked photo, previewed immediately but only uploaded on Save
  // (inside useUpsertProfile) — backing out discards it, like every other field.
  const [pickedPhoto, setPickedPhoto] = useState<LocalPhoto | null>(null);
  // Removing is staged the same way: the preview drops to initials at once,
  // but the stored photo is only deleted on Save.
  const [removedAvatar, setRemovedAvatar] = useState<string | null>(null);
  const removePhoto = removedAvatar != null;

  const scroll = useRef<ScrollView>(null);
  const footerHeight = useRef(0);

  const canSave = name.trim().length > 0 && !upsertProfile.isPending;
  const hasPhoto = pickedPhoto != null || (!removePhoto && profile.avatarUrl != null);

  const handlePhotoPress = () => {
    haptics.tap();
    // Nothing to remove, so there is nothing to choose between.
    if (!hasPhoto) {
      void pickFromLibrary();
      return;
    }
    Alert.alert('Profile photo', undefined, [
      { text: 'Choose a new photo', onPress: () => void pickFromLibrary() },
      { text: 'Remove photo', style: 'destructive', onPress: removeCurrentPhoto },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const removeCurrentPhoto = () => {
    setPickedPhoto(null);
    // Only a saved photo has anything to delete. If the one on screen was
    // picked this session and never saved, removing it just discards the pick.
    setRemovedAvatar(profile.avatarUrl ?? null);
  };

  const pickFromLibrary = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission required', 'Photo library access is needed to pick a photo.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (!result.canceled) {
      const asset = result.assets[0];
      // Dimensions let the upload resize without decoding the photo just to
      // measure it.
      setPickedPhoto({
        uri: asset.uri,
        mimeType: asset.mimeType ?? null,
        width: asset.width,
        height: asset.height,
      });
      // A new photo supersedes a removal made earlier in this session.
      setRemovedAvatar(null);
    }
  };

  const handleSave = async () => {
    if (!canSave) return;
    haptics.impact();
    try {
      const saved = await upsertProfile.mutateAsync({
        name: name.trim(),
        program,
        // 'Grad' has no numeric year; store null rather than fabricate one.
        year: typeof year === 'number' ? year : null,
        bio: bio.trim(),
        location: pickupArea.trim(),
        previousAvatar: removedAvatar ?? profile.avatarUrl,
        photo: pickedPhoto,
        removePhoto,
      });
      if (saved?.retryReplacement) {
        const retry = saved.retryReplacement;
        const warn = () => Alert.alert('Profile saved', "Your new photo is live. We couldn't remove the previous file.", [
          { text: 'Close', style: 'cancel' },
          { text: 'Retry removal', onPress: () => void retry().catch(warn) },
        ]);
        warn();
      }
      if (saved?.removalPending) {
        Alert.alert('Profile saved', 'Tap Save again to finish removing the photo.');
        return;
      }
      navigation.goBack();
    } catch (e) {
      Alert.alert('Could not save changes', errorMessage(e, 'Please try again.'));
    }
  };

  return (
    <Screen background="surface" edges={['top', 'bottom']}>
      <ScreenHeader title="Edit profile" onBack={() => navigation.goBack()} variant="large" />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          ref={scroll}
          onLayout={() => {
            const focused = TextInput.State.currentlyFocusedInput();
            if (focused) scroll.current?.getScrollResponder()?.scrollResponderScrollNativeHandleToKeyboard(
              focused, footerHeight.current + 12, true,
            );
          }}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <ProfileFields
            photo={pickedPhoto?.uri ?? (removePhoto ? null : profile.avatarUrl)}
            onPhotoPress={handlePhotoPress}
            name={name} setName={setName}
            program={program} setProgram={setProgram}
            year={year} setYear={setYear}
            bio={bio} setBio={setBio}
          />
          {/* Default pickup area */}
          <InputField
            label="Default pickup area"
            value={pickupArea}
            maxLength={LIMITS.pickup}
            onChangeText={setPickupArea}
            placeholder="e.g. UCC, Richmond Row"
          />
        </ScrollView>
        <View style={fieldStyles.footer} onLayout={e => { footerHeight.current = e.nativeEvent.layout.height; }}>
          <PrimaryButton
            title="Save changes"
            onPress={handleSave}
            disabled={!canSave}
            loading={upsertProfile.isPending}
          />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 },
});
