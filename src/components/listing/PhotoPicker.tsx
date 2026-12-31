import { useRef, useState, type ComponentProps } from 'react';
import { Image, Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, SIZES } from '../../constants/theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { haptics } from '../../lib/haptics';
import type { EditablePhoto } from '../../hooks/useListingEdits';
import PressableScale from '../PressableScale';
import LockedHint from './LockedHint';

type Props = {
  editable?: boolean;
  photos: EditablePhoto[];
  onAdd: () => void;
  onRemove: (index: number) => void;
  onCrop?: (index: number) => void;
  onReorder?: (photos: EditablePhoto[]) => void;
  maxPhotos: number;
  locked?: boolean;
  onLockedPress?: () => void;
  allowAdd?: boolean;
  minPhotos?: number;
};

const WIDTH = 92;
const GAP = 10;

export default function PhotoPicker({
  editable = true, photos, onAdd, onRemove, onCrop, onReorder, maxPhotos,
  locked, onLockedPress, allowAdd = true, minPhotos = 0,
}: Props) {
  const gallery = useRef<ScrollView>(null);
  const reduced = useReducedMotion();
  const [selected, setSelected] = useState<number | null>(null);
  const canAdd = allowAdd && !locked && photos.length < maxPhotos;
  const canRemove = photos.length > minPhotos;

  const addPhoto = () => {
    Keyboard.dismiss();
    setSelected(null);
    onAdd();
  };

  if (canAdd && !photos.length) {
    return (
      <PressableScale
        style={styles.coverTarget}
        disabled={!editable}
        onPress={addPhoto}
        accessibilityRole="button"
        accessibilityLabel="Add photo"
        accessibilityHint="Your first photo becomes the cover"
      >
        <View style={styles.coverIcon}>
          <Ionicons name="camera-outline" size={25} color={COLORS.primary} accessible={false} />
        </View>
        <View style={styles.coverCopy}>
          <Text style={styles.coverTitle} maxFontSizeMultiplier={1.5}>Add photos</Text>
          <Text style={styles.coverHelp} maxFontSizeMultiplier={1.6}>Your first photo becomes the cover.</Text>
        </View>
        <Ionicons name="add" size={20} color={COLORS.primary} accessible={false} />
      </PressableScale>
    );
  }

  const move = (from: number, to: number) => {
    const next = [...photos];
    [next[from], next[to]] = [next[to], next[from]];
    onReorder?.(next);
    setSelected(to);
    haptics.tap();
    gallery.current?.scrollTo({ x: (to + Number(canAdd)) * (WIDTH + GAP), animated: !reduced });
  };

  return (
    <View>
      <ScrollView
        ref={gallery}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.strip}
      >
        {canAdd && (
          <PressableScale
            style={styles.tile}
            disabled={!editable}
            onPress={addPhoto}
            accessibilityLabel="Add photo"
            accessibilityHint={`${photos.length} of ${maxPhotos} photos. The first photo is the cover.`}
            accessibilityRole="button"
          >
            {({ pressed }) => (
              <>
                <Ionicons name={pressed ? 'camera' : 'camera-outline'} size={24} color={COLORS.primary} />
                <Text maxFontSizeMultiplier={1.4} style={styles.add}>Add photo</Text>
              </>
            )}
          </PressableScale>
        )}
        {photos.map((photo, i) => {
          const active = !locked && selected === i;
          const hasActions = canRemove || !!onReorder || !!(onCrop && photo.original);
          return (
            <PressableScale
              key={photo.uri + i}
              style={styles.tile}
              disabled={!editable || (!locked && !hasActions)}
              accessibilityRole={locked || hasActions ? 'button' : 'image'}
              accessibilityLabel={`Photo ${i + 1} of ${photos.length}${i === 0 ? ', cover' : ''}`}
              accessibilityHint={locked ? 'Requires review to change' : hasActions ? 'Show photo actions' : undefined}
              accessibilityState={{ selected: active }}
              onPress={() => {
                if (locked) return onLockedPress?.();
                Keyboard.dismiss();
                setSelected(active ? null : i);
              }}
            >
              <Image source={{ uri: photo.uri }} resizeMode="cover" style={StyleSheet.absoluteFill} />
              {hasActions && !locked && (
                <View style={styles.more}>
                  <Ionicons name="ellipsis-horizontal" color={COLORS.white} size={16} />
                </View>
              )}
              {active && <View style={styles.selection} />}
            </PressableScale>
          );
        })}
      </ScrollView>
      {editable && selected !== null && !locked && photos[selected] && (
        <View style={styles.actions}>
          <Text style={styles.position} maxFontSizeMultiplier={1.4} accessibilityLiveRegion="polite">
            {selected === 0 ? 'Cover' : `Photo ${selected + 1}`}
          </Text>
          {onReorder && selected > 0 && (
            <PhotoAction icon="arrow-back-outline" label={`Move photo ${selected + 1} earlier`}
              onPress={() => move(selected, selected - 1)} />
          )}
          {onReorder && selected < photos.length - 1 && (
            <PhotoAction icon="arrow-forward-outline" label={`Move photo ${selected + 1} later`}
              onPress={() => move(selected, selected + 1)} />
          )}
          {onCrop && photos[selected].original && (
            <PhotoAction icon="crop-outline" label={`Crop photo ${selected + 1}`}
              onPress={() => onCrop(selected)} />
          )}
          {canRemove && (
            <PhotoAction icon="trash-outline" label={`Remove photo ${selected + 1}`}
              onPress={() => {
                onRemove(selected);
                setSelected(null);
              }} />
          )}
        </View>
      )}
      {locked && (
        <PressableScale style={styles.hint} onPress={onLockedPress} accessibilityRole="button"
          accessibilityLabel="Photos require review to change">
          <LockedHint label="Photos require review to change" />
        </PressableScale>
      )}
    </View>
  );
}

function PhotoAction({ icon, label, onPress }: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  return (
    <PressableScale style={styles.action} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      {({ pressed }) => (
        <Ionicons name={pressed ? icon.replace(/-outline$/, '') as typeof icon : icon} size={22} color={COLORS.text} />
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  strip: { paddingHorizontal: 16, gap: GAP },
  coverTarget: {
    minHeight: 111, marginHorizontal: 16, paddingHorizontal: 17, paddingVertical: 16,
    borderRadius: 21, borderCurve: 'continuous', backgroundColor: COLORS.primaryTint,
    flexDirection: 'row', alignItems: 'center', gap: 13,
  },
  coverIcon: {
    width: 48, height: 48, borderRadius: 16, backgroundColor: COLORS.white,
    alignItems: 'center', justifyContent: 'center',
  },
  coverCopy: { flex: 1 },
  coverTitle: { color: COLORS.primary, fontFamily: FONTS.bold, fontSize: 18 },
  coverHelp: { color: COLORS.textSecondary, fontSize: 13, marginTop: 3 },
  tile: {
    width: WIDTH, height: 100, borderRadius: 14, overflow: 'hidden', gap: 5,
    alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.surfaceAlt,
  },
  add: { color: COLORS.primary, fontSize: SIZES.md, fontWeight: '600', textAlign: 'center' },
  more: {
    position: 'absolute', top: 6, right: 6, width: 24, height: 24, borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center',
  },
  selection: { ...StyleSheet.absoluteFill, borderWidth: 3, borderRadius: 14, borderColor: COLORS.primary },
  actions: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, marginTop: 4 },
  action: { height: 44, width: 44, alignItems: 'center', justifyContent: 'center' },
  position: { flex: 1, fontSize: SIZES.md, fontWeight: '600', color: COLORS.text },
  hint: { paddingHorizontal: 20 },
});
