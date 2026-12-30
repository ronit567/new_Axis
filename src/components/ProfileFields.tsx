import { useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LIMITS } from '../constants/limits';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import { haptics } from '../lib/haptics';
import { deriveInitials } from '../repositories/mappers';
import type { YearOfStudy } from '../types';
import Avatar from './Avatar';
import InputField from './InputField';
import PressableScale from './PressableScale';
import BottomSheet from './layout/BottomSheet';
import SheetOptions from './layout/SheetOptions';
import { fieldStyles } from './listing/fieldStyles';

const PROGRAMS = [
  'Ivey HBA', 'Computer Science', 'Medical Sciences', 'Engineering',
  'Business Administration', 'Arts and Humanities', 'Social Science', 'Science',
];
const YEARS: YearOfStudy[] = [1, 2, 3, 4, 'Grad'];

type Props = {
  setup?: boolean;
  photo?: string | null;
  onPhotoPress: () => void;
  name: string;
  setName: (name: string) => void;
  program: string;
  setProgram: (program: string) => void;
  year: YearOfStudy;
  setYear: (year: YearOfStudy) => void;
  bio: string;
  setBio: (bio: string) => void;
};

export default function ProfileFields({
  setup, photo, onPhotoPress, name, setName, program, setProgram, year, setYear, bio, setBio,
}: Props) {
  const [open, setOpen] = useState(false);
  const photoLabel = setup ? 'Add a profile photo' : photo ? 'Change or remove profile photo' : 'Add profile photo';
  return (
    <>
      <PressableScale style={styles.photo} accessibilityRole="button" accessibilityLabel={photoLabel}
        onPress={onPhotoPress}>
        {({ pressed }) => (
          <>
            <View>
              <Avatar url={photo} initials={deriveInitials(name) || '?'} color={COLORS.primarySoft}
                size={84} textStyle={styles.initials} />
              <View style={styles.camera}>
                <Ionicons name={pressed ? 'camera' : 'camera-outline'} size={16} color={COLORS.white} />
              </View>
            </View>
            <Text style={styles.link}>{photo ? 'Change photo' : setup ? 'Add a photo' : 'Add photo'}</Text>
          </>
        )}
      </PressableScale>
      <InputField label="Full name" value={name} maxLength={LIMITS.name} onChangeText={setName}
        placeholder={setup ? 'Ronit Sharma' : 'Your name'} autoCapitalize="words" />

      <Text style={fieldStyles.label}>Program</Text>
      <PressableScale
        style={styles.program}
        onPress={() => {
          Keyboard.dismiss();
          haptics.tap();
          setOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Program, ${program}`}
        accessibilityState={{ expanded: open }}
      >
        <Text style={styles.value}>{program}</Text>
        <Ionicons name="chevron-forward" size={16} color={COLORS.textMuted} />
      </PressableScale>
      <BottomSheet title="Program" visible={open} onClose={() => setOpen(false)}>
        <SheetOptions options={PROGRAMS} value={program} onSelect={choice => {
          setProgram(choice);
          setOpen(false);
        }} />
      </BottomSheet>

      <Text style={fieldStyles.label}>Year of study</Text>
      <View style={styles.years}>
        {YEARS.map(y => (
          <PressableScale
            key={y}
            style={[styles.year, year === y && styles.selected]}
            onPress={() => {
              haptics.tap();
              setYear(y);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: year === y }}
          >
            <Text maxFontSizeMultiplier={1.5} style={[styles.yearText, year === y && styles.selectedText]}>{y}</Text>
          </PressableScale>
        ))}
      </View>

      <View style={styles.bioHeader}>
        <Text style={fieldStyles.label}>{setup ? 'About you (optional)' : 'Bio'}</Text>
        <Text style={styles.count}>{bio.length}/{LIMITS.bio}</Text>
      </View>
      <InputField
        multiline
        autoCapitalize="sentences"
        value={bio}
        maxLength={LIMITS.bio}
        onChangeText={text => setBio(text.slice(0, LIMITS.bio))}
        placeholder={setup ? '2nd-year Ivey student, mostly selling textbooks & dorm stuff.' : 'Tell buyers a bit about yourself.'}
      />
    </>
  );
}

const styles = StyleSheet.create({
  photo: { alignSelf: 'center', alignItems: 'center', gap: 10, marginBottom: 20 },
  initials: { fontSize: SIZES.xxl, fontFamily: FONTS.bold, color: COLORS.primary },
  camera: {
    position: 'absolute', bottom: 0, right: 0, width: 28, height: 28, borderRadius: 14,
    backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: COLORS.white,
  },
  link: { fontSize: SIZES.base, color: COLORS.primary, fontFamily: FONTS.semibold },
  program: {
    flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 6, marginBottom: 16,
    backgroundColor: COLORS.surfaceAlt, borderRadius: SIZES.borderRadius,
    minHeight: SIZES.inputHeight, paddingVertical: 12, paddingHorizontal: 14,
  },
  value: { flex: 1, color: COLORS.text, fontSize: SIZES.base },
  years: { flexDirection: 'row', gap: 8, marginTop: 6, marginBottom: 16 },
  year: {
    flexGrow: 1, minHeight: SIZES.inputHeight, justifyContent: 'center', alignItems: 'center',
    borderRadius: SIZES.borderRadius, backgroundColor: COLORS.surfaceAlt, paddingHorizontal: 6,
  },
  selected: { backgroundColor: COLORS.primary },
  yearText: { fontSize: SIZES.base, fontFamily: FONTS.semibold, color: COLORS.text },
  selectedText: { color: COLORS.white },
  bioHeader: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 6 },
  count: { color: COLORS.textMuted, fontSize: SIZES.sm, fontVariant: ['tabular-nums'] },
});
