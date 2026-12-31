import { StyleSheet } from 'react-native';

export const listingGridStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 24,
  },
  photo: {
    aspectRatio: 1,
    width: '100%',
    borderRadius: 15,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
});
