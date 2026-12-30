import { errorMessage } from '../lib/errors';
import ErrorState from '../components/ErrorState';
import { LIMITS } from '../constants/limits';
import { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TextInput,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import { COLORS, SIZES, SHADOWS } from '../constants/theme';
import { RootStackParamList, SellerProfile, YearOfStudy } from '../types';
import RotatingChevron from '../components/RotatingChevron';
import PressableScale from '../components/PressableScale';
import InputField from '../components/InputField';
import PrimaryButton from '../components/PrimaryButton';
import Avatar from '../components/Avatar';
import { haptics } from '../lib/haptics';
import { useCurrentProfile, useUpsertProfile } from '../hooks/useProfile';
import { deriveInitials } from '../repositories/mappers';
import { LocalPhoto } from '../repositories/StorageRepository';

type Props = NativeStackScreenProps<RootStackParamList, 'EditProfile'>;

const PROGRAMS = [
  'Ivey HBA',
  'Computer Science',
  'Medical Sciences',
  'Engineering',
  'Business Administration',
  'Arts and Humanities',
  'Social Science',
  'Science',
];

const YEARS: YearOfStudy[] = [1, 2, 3, 4, 'Grad'];

export default function EditProfileScreen({ navigation }: Props) {
  const { data: profile, isLoading, isError, error, refetch } = useCurrentProfile();

  if (isError && !profile) {
    return (
      <Screen background="surface">
        <ScreenHeader title="Edit profile" onBack={() => navigation.goBack()} bordered />
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      </Screen>
    );
  }
  if (isLoading || !profile) {
    return (
      <Screen background="surface">
        <ScreenHeader title="Edit profile" onBack={() => navigation.goBack()} bordered />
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
  const [showProgramPicker, setShowProgramPicker] = useState(false);
  // A freshly-picked photo, previewed immediately but only uploaded on Save
  // (inside useUpsertProfile) — backing out discards it, like every other field.
  const [pickedPhoto, setPickedPhoto] = useState<LocalPhoto | null>(null);
  // Removing is staged the same way: the preview drops to initials at once,
  // but the stored photo is only deleted on Save.
  const [removedAvatar, setRemovedAvatar] = useState<string | null>(null);
  const removePhoto = removedAvatar != null;

  const [bioFocused, setBioFocused] = useState(false);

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
      await upsertProfile.mutateAsync({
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
      navigation.goBack();
    } catch (e) {
      Alert.alert('Could not save changes', errorMessage(e, 'Please try again.'));
    }
  };

  return (
    <Screen background="surface">
      <ScreenHeader
        title="Edit profile"
        onBack={() => navigation.goBack()}
        bordered
        trailing={
          <PressableScale
            onPress={handleSave}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            scaleTo={0.92}
            disabled={!canSave}
            accessibilityRole="button"
            accessibilityLabel="Save profile"
          >
            <Text style={[styles.saveText, !canSave ? styles.saveTextDisabled : null]}>Save</Text>
          </PressableScale>
        }
      />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Avatar */}
          <View style={styles.avatarSection}>
            <PressableScale
              style={styles.avatarWrap}
              onPress={handlePhotoPress}
              scaleTo={0.96}
              accessibilityRole="button"
              accessibilityLabel={hasPhoto ? 'Change or remove profile photo' : 'Add profile photo'}
            >
              <Avatar
                url={pickedPhoto?.uri ?? (removePhoto ? null : profile.avatarUrl)}
                initials={deriveInitials(name) || '?'}
                color={profile.avatarColor}
                size={84}
                style={styles.avatarShadow}
                textStyle={styles.avatarText}
              />
              {/* Outside the Avatar so its overflow:hidden circle can't clip it. */}
              <View style={styles.cameraBtn}>
                <Ionicons name="camera" size={13} color={COLORS.white} />
              </View>
            </PressableScale>
            <PressableScale
              onPress={handlePhotoPress}
              scaleTo={0.94}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel={hasPhoto ? 'Change or remove profile photo' : 'Add profile photo'}
            >
              <Text style={styles.changePhoto}>{hasPhoto ? 'Change photo' : 'Add photo'}</Text>
            </PressableScale>
          </View>

          {/* Full name */}
          <InputField
            label="Full name"
            value={name}
            maxLength={LIMITS.name}
            onChangeText={setName}
            placeholder="Your name"
            autoCapitalize="words"
          />

          {/* Program */}
          <Text style={styles.fieldLabel}>Program</Text>
          <PressableScale
            style={styles.dropdown}
            onPress={() => {
              haptics.tap();
              setShowProgramPicker(!showProgramPicker);
            }}
            scaleTo={0.98}
            accessibilityRole="button"
            accessibilityLabel={`Program, ${program}`}
            accessibilityState={{ expanded: showProgramPicker }}
          >
            <Text style={styles.dropdownText}>{program}</Text>
            <RotatingChevron open={showProgramPicker} size={16} color={COLORS.textMuted} />
          </PressableScale>
          {showProgramPicker && (
            <View style={styles.dropdownList}>
              {PROGRAMS.map(p => (
                <PressableScale
                  key={p}
                  style={[styles.dropdownItem, p === program ? styles.dropdownItemActive : null]}
                  onPress={() => {
                    haptics.tap();
                    setProgram(p);
                    setShowProgramPicker(false);
                  }}
                  scaleTo={0.98}
                  accessibilityRole="button"
                  accessibilityState={{ selected: p === program }}
                >
                  <Text style={[styles.dropdownItemText, p === program ? styles.dropdownItemTextActive : null]}>
                    {p}
                  </Text>
                </PressableScale>
              ))}
            </View>
          )}

          {/* Year */}
          <Text style={[styles.fieldLabel, { marginTop: 16 }]}>Year of study</Text>
          <View style={styles.yearsRow}>
            {YEARS.map(y => (
              <PressableScale
                key={y}
                style={[styles.yearBtn, year === y ? styles.yearBtnActive : null]}
                onPress={() => {
                  haptics.tap();
                  setYear(y);
                }}
                scaleTo={0.94}
                accessibilityRole="button"
                accessibilityState={{ selected: year === y }}
              >
                <Text style={[styles.yearBtnText, year === y ? styles.yearBtnTextActive : null]}>
                  {y}
                </Text>
              </PressableScale>
            ))}
          </View>

          {/* Bio */}
          <View style={styles.descHeader}>
            <Text style={[styles.fieldLabel, { marginBottom: 0 }]}>Bio</Text>
            <Text style={styles.charCount}>{bio.length}/{LIMITS.bio}</Text>
          </View>
          {/*
            InputField (shared component) doesn't support multiline, so the
            bio field reproduces its border/focus styling locally instead of
            editing the shared component.
          */}
          <View style={[styles.bioWrapper, bioFocused ? styles.bioWrapperFocused : null]}>
            <TextInput
              style={styles.bioInput}
              value={bio}
              maxLength={LIMITS.bio}
              onChangeText={t => setBio(t.slice(0, LIMITS.bio))}
              placeholder="Tell buyers a bit about yourself."
              placeholderTextColor={COLORS.textMuted}
              multiline
              textAlignVertical="top"
              onFocus={() => setBioFocused(true)}
              onBlur={() => setBioFocused(false)}
            />
          </View>

          {/* Default pickup area */}
          <InputField
            label="Default pickup area"
            value={pickupArea}
            maxLength={LIMITS.pickup}
            onChangeText={setPickupArea}
            placeholder="e.g. UCC, Richmond Row"
          />

          <PrimaryButton
            title="Save changes"
            onPress={handleSave}
            disabled={!canSave}
            loading={upsertProfile.isPending}
            style={styles.saveBtn}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  saveText: {
    fontSize: SIZES.base,
    fontWeight: '700',
    color: COLORS.primary,
  },
  saveTextDisabled: {
    opacity: 0.4,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 48,
  },

  /* avatar */
  avatarSection: {
    alignItems: 'center',
    marginBottom: 28,
  },
  avatarWrap: {
    marginBottom: 10,
  },
  avatarShadow: {
    ...SHADOWS.raised,
  },
  avatarText: {
    fontSize: SIZES.xl,
  },
  cameraBtn: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: COLORS.white,
    ...SHADOWS.card,
  },
  changePhoto: {
    fontSize: SIZES.sm,
    color: COLORS.primary,
    fontWeight: '600',
  },

  /* fields */
  fieldLabel: {
    fontSize: SIZES.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
    marginBottom: 8,
  },
  dropdown: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    borderRadius: SIZES.borderRadiusSm,
    height: SIZES.inputHeight,
    paddingHorizontal: 14,
    backgroundColor: COLORS.white,
  },
  dropdownText: {
    fontSize: SIZES.base,
    color: COLORS.text,
  },
  dropdownList: {
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    borderRadius: SIZES.borderRadiusSm,
    backgroundColor: COLORS.white,
    marginTop: 4,
    overflow: 'hidden',
  },
  dropdownItem: {
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.divider,
  },
  dropdownItemActive: {
    backgroundColor: COLORS.primaryTint,
  },
  dropdownItemText: {
    fontSize: SIZES.base,
    color: COLORS.text,
  },
  dropdownItemTextActive: {
    color: COLORS.primary,
    fontWeight: '600',
  },
  yearsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  yearBtn: {
    flex: 1,
    height: 40,
    borderRadius: SIZES.borderRadiusSm,
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.white,
  },
  yearBtnActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  yearBtnText: {
    fontSize: SIZES.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
  },
  yearBtnTextActive: {
    color: COLORS.white,
    fontWeight: '700',
  },
  descHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  charCount: {
    fontSize: SIZES.xs,
    color: COLORS.textMuted,
    fontVariant: ['tabular-nums'],
  },
  bioWrapper: {
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    borderRadius: SIZES.borderRadiusSm,
    backgroundColor: COLORS.white,
    marginBottom: 16,
  },
  bioWrapperFocused: {
    borderColor: COLORS.inputBorderFocused,
    backgroundColor: COLORS.primaryTint,
  },
  bioInput: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    fontSize: SIZES.base,
    color: COLORS.text,
    minHeight: 90,
    textAlignVertical: 'top',
  },
  saveBtn: {
    marginTop: 12,
  },
});
