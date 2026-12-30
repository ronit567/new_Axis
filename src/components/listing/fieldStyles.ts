import { StyleSheet } from 'react-native';
import { COLORS, SIZES } from '../../constants/theme';

export const fieldStyles = StyleSheet.create({
  label: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: COLORS.ink },
  input: {
    backgroundColor: COLORS.field,
    borderRadius: SIZES.borderRadius,
    minHeight: 50,
    paddingHorizontal: 15,
    paddingVertical: 12,
    fontSize: 17,
    color: COLORS.ink,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: COLORS.white,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
});
