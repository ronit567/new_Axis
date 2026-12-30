import { errorMessage } from '../lib/errors';
import { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import Screen from '../components/layout/Screen';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import PrimaryButton from '../components/PrimaryButton';
import StepHeader from '../components/StepHeader';
import ProfileFields from '../components/ProfileFields';
import { RootStackParamList, YearOfStudy } from '../types';
import { useAuth } from '../context/AuthContext';
import { useUpsertProfile } from '../hooks/useProfile';
import { LocalPhoto } from '../repositories/StorageRepository';
import { haptics } from '../lib/haptics';

type Props = NativeStackScreenProps<RootStackParamList, 'SetupProfile'>;

function initialFullName(fullName: unknown): string {
  return typeof fullName === 'string' ? fullName : '';
}

export default function SetupProfileScreen(_props: Props) {
  const { user } = useAuth();
  const upsertProfile = useUpsertProfile();
  const [name, setName] = useState(() => initialFullName(user?.user_metadata?.full_name));
  const [program, setProgram] = useState('Ivey HBA');
  const [year, setYear] = useState<YearOfStudy>(2);
  const [aboutYou, setAboutYou] = useState('');
  // Previewed immediately, uploaded on Finish (inside useUpsertProfile) — same
  // deferred-upload shape as EditProfile, so nothing is stored for a user who
  // abandons onboarding.
  const [pickedPhoto, setPickedPhoto] = useState<LocalPhoto | null>(null);

  const canFinish = name.trim().length > 0 && !upsertProfile.isPending;

  const handlePickPhoto = async () => {
    haptics.tap();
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
    }
  };

  // This screen is a mandatory gate — RootNavigator only mounts it when a
  // signed-in user has no `profiles` row yet, so there's nothing to go back
  // to and no manual navigation on success: the upsert's cache update flips
  // useCurrentProfile from null, and RootNavigator swaps to the main app.
  //
  // `verified` isn't set here — a DB trigger (migration 0004) recomputes it
  // server-side from the user's real email, so a modified client can't claim
  // a trust badge it hasn't earned by just sending `verified: true`.
  const handleFinish = async () => {
    if (!canFinish) return;
    haptics.impact();
    try {
      await upsertProfile.mutateAsync({
        name: name.trim(),
        program,
        // 'Grad' has no numeric year; store null rather than fabricate one.
        year: typeof year === 'number' ? year : null,
        bio: aboutYou.trim(),
        photo: pickedPhoto,
      });
    } catch (e) {
      Alert.alert(
        'Could not save profile',
        errorMessage(e, 'Please try again.'),
      );
    }
  };

  return (
    <Screen background="surface">
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* No onBack: this is a mandatory gate reached after auth, so there's
              nothing to return to — but the step indicator is kept so the flow
              still reads as "Step 3 of 3" like CreateAccount/VerifyEmail. */}
          <StepHeader currentStep={3} totalSteps={3} />

          <Text style={styles.stepLabel}>Step 3 of 3</Text>
          <Text style={styles.title}>Set up your profile</Text>
          <Text style={styles.subtitle}>
            A real name and photo build trust with buyers and sellers.
          </Text>

          <ProfileFields
            setup photo={pickedPhoto?.uri} onPhotoPress={handlePickPhoto}
            name={name} setName={setName}
            program={program} setProgram={setProgram}
            year={year} setYear={setYear}
            bio={aboutYou} setBio={setAboutYou}
          />
          <PrimaryButton
            title="Finish & explore"
            onPress={handleFinish}
            disabled={!canFinish}
            loading={upsertProfile.isPending}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 40,
  },
  stepLabel: {
    fontSize: SIZES.xs,
    color: COLORS.textMuted,
    marginBottom: 6,
    fontFamily: FONTS.semibold,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  title: {
    fontSize: SIZES.xxl,
    fontFamily: FONTS.bold,
    color: COLORS.text,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: SIZES.base,
    color: COLORS.textSecondary,
    marginBottom: 24,
    lineHeight: 21,
  },
});
