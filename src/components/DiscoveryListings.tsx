import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Listing } from '../types';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import { useDiscoveryListings } from '../hooks/useListings';
import ListingCard from './ListingCard';

type Props = {
  title: string;
  category?: string;
  excludeId?: string;
  onOpen: (item: Listing) => void;
  onSave: (item: Listing) => void;
};

export default function DiscoveryListings({ title, category, excludeId, onOpen, onSave }: Props) {
  const { data } = useDiscoveryListings(category, excludeId);
  if (!data?.length) return null;

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.cards}
      >
        {data.map(item => (
          <ListingCard key={item.id} item={item} style={styles.card} onPress={onOpen} onSave={onSave} />
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginVertical: 16 },
  title: { fontFamily: FONTS.bold, fontSize: SIZES.lg, color: COLORS.text, marginBottom: 12 },
  cards: { gap: 12, paddingBottom: 4 },
  card: { width: 156 },
});
