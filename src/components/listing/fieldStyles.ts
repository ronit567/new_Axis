import { StyleSheet } from 'react-native';
import { COLORS, SIZES, FONTS } from '../../constants/theme';

export const fieldStyles = StyleSheet.create({
  label: { fontFamily: FONTS.semibold, fontSize: SIZES.md, lineHeight: 18, color: COLORS.textSecondary },
  input: {
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: SIZES.borderRadius,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: SIZES.base,
    color: COLORS.text,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: COLORS.white,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
});
