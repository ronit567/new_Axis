import { useRef } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View, type LayoutRectangle } from 'react-native';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { COLORS, SIZES } from '../../constants/theme';
import { fieldStyles } from './fieldStyles';
import { MAX_PHOTOS, type useListingForm } from './useListingForm';
import PhotoPicker from './PhotoPicker';
import TitleField from './TitleField';
import PriceToggles from './PriceToggles';
import DetailPicker from './DetailPicker';
import DescriptionField from './DescriptionField';

type Props = {
  form: ReturnType<typeof useListingForm>;
  posting?: boolean;
  editing?: boolean;
  locked?: boolean;
  onLockedPress?: () => void;
};

type Field = 'title' | 'price' | 'description' | 'courseCode';

export default function ListingFields({ form, posting = false, editing, locked, onLockedPress }: Props) {
  const price = useRef<TextInput>(null);
  const scroll = useRef<ScrollView>(null);
  const reduced = useReducedMotion();
  const focused = useRef<Field | null>(null);
  const bounds = useRef<Partial<Record<Field, LayoutRectangle>>>({});
  const height = useRef(0);
  const offset = useRef(0);

  // The keyboard and fixed footer both shrink the visible part of the form.
  const reveal = () => {
    const field = focused.current && bounds.current[focused.current];
    if (!field || !height.current) return;
    const bottom = field.y + field.height + 12;
    if (bottom > offset.current + height.current) {
      scroll.current?.scrollTo({ y: bottom - height.current, animated: !reduced });
    } else if (field.y < offset.current) {
      scroll.current?.scrollTo({ y: field.y, animated: !reduced });
    }
  };
  const layout = (field: Field, rect: LayoutRectangle) => {
    bounds.current[field] = rect;
    if (focused.current === field) reveal();
  };
  const focusEvents = (field: Field) => ({
    onFocus: () => {
      focused.current = field;
      reveal();
    },
    onBlur: () => {
      if (focused.current === field) focused.current = null;
    },
  });

  return (
    <ScrollView
      ref={scroll}
      onScroll={e => { offset.current = e.nativeEvent.contentOffset.y; }}
      scrollEventThrottle={16}
      onLayout={e => {
        height.current = e.nativeEvent.layout.height;
        reveal();
      }}
      accessibilityElementsHidden={posting}
      importantForAccessibility={posting ? 'no-hide-descendants' : 'auto'}
      pointerEvents={posting ? 'none' : 'auto'}
      contentContainerStyle={styles.body}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.photos}>
        <PhotoPicker
          editable={!posting}
          photos={form.photos}
          onAdd={form.handleAddPhoto}
          onRemove={form.handleRemovePhoto}
          onCrop={editing ? undefined : form.handleCropPhoto}
          onReorder={editing ? undefined : form.setPhotos}
          maxPhotos={MAX_PHOTOS}
          locked={locked}
          onLockedPress={onLockedPress}
          allowAdd={!editing}
          minPhotos={editing ? 1 : 0}
        />
      </View>
      <View style={styles.field} onLayout={e => layout('title', e.nativeEvent.layout)}>
        <Text style={fieldStyles.label}>Title</Text>
        <TitleField
          value={form.title}
          onChange={form.setTitle}
          onNext={() => price.current?.focus()}
          editable={!posting}
          locked={locked}
          onLockedPress={onLockedPress}
          {...focusEvents('title')}
        />
      </View>
      <View style={styles.field} onLayout={e => layout('price', e.nativeEvent.layout)}>
        <Text style={fieldStyles.label}>Price</Text>
        <PriceToggles
          inputRef={price}
          editable={!posting}
          price={form.price}
          onPriceChange={form.setPrice}
          isFree={form.isFree}
          onToggleFree={form.handleFree}
          isTrade={form.isTrade}
          onToggleTrade={form.handleTrade}
          {...focusEvents('price')}
        />
      </View>
      <View>
        <Text style={fieldStyles.label} accessibilityRole="header">Details</Text>
        <DetailPicker label="Category" value={form.category} onChange={form.setCategory}
          editable={!posting} locked={locked} onLockedPress={onLockedPress} />
        <DetailPicker label="Condition" value={form.condition} onChange={form.setCondition}
          editable={!posting} locked={locked} onLockedPress={onLockedPress} />
        <DetailPicker label="Pickup" value={form.pickup} onChange={form.setPickup} editable={!posting} />
      </View>
      {form.category === 'Textbooks' && (
        <View style={styles.field} onLayout={e => layout('courseCode', e.nativeEvent.layout)}>
          <Text style={fieldStyles.label}>Course code (optional)</Text>
          <TextInput
            style={fieldStyles.input}
            accessibilityLabel="Course code (optional)"
            placeholder="CHEM 2213"
            placeholderTextColor={COLORS.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={24}
            editable={!posting}
            value={form.courseCode}
            onChangeText={form.setCourseCode}
            {...focusEvents('courseCode')}
          />
          {!form.courseCodeValid && (
            <Text style={styles.courseHint}>Enter a course code like CHEM 2213 or clear the field.</Text>
          )}
        </View>
      )}
      <View style={styles.field} onLayout={e => layout('description', e.nativeEvent.layout)}>
        <Text style={fieldStyles.label}>Description</Text>
        <DescriptionField editable={!posting} value={form.description} onChange={form.setDescription}
          {...focusEvents('description')} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  courseHint: { color: COLORS.textSecondary, fontSize: SIZES.sm },
  body: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 20, gap: 20 },
  photos: { marginHorizontal: -16 },
  field: { gap: 7 },
});
