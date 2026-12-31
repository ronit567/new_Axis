import { StyleSheet } from 'react-native';
import { COLORS, FONTS, SIZES } from '../../constants/theme';

export const authStyles = StyleSheet.create({
  container: { flexGrow: 1, width: "100%", maxWidth: 480, alignSelf: "center", paddingHorizontal: 20, paddingTop: 4, paddingBottom: 40 },
  backBtn: { alignSelf: 'flex-start', marginLeft: -10, marginBottom: 16 },
  stepLabel: { fontSize: SIZES.md, color: COLORS.primary, marginBottom: 8, fontFamily: FONTS.semibold },
  title: { fontSize: 34, letterSpacing: -1.25, fontFamily: FONTS.bold, color: COLORS.text, marginBottom: 8 },
  subtitle: { fontSize: SIZES.base, lineHeight: 21, color: COLORS.textSecondary, marginBottom: 24 },
  form: { paddingBottom: 10 },
  submit: { marginTop: 8 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', marginTop: 24 },
  note: { color: COLORS.textSecondary, fontSize: SIZES.md },
  link: { color: COLORS.primary, fontSize: SIZES.md, fontFamily: FONTS.semibold },
  emailHighlight: { color: COLORS.text, fontFamily: FONTS.semibold },
  resendRow: { marginBottom: 24, alignSelf: 'center', paddingVertical: 8 },
  timerText: { color: COLORS.primary, fontFamily: FONTS.semibold, fontVariant: ['tabular-nums'] },
  resendActive: { textDecorationLine: 'underline' },
});
