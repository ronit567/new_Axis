import { View, Text, TextInput, StyleSheet } from 'react-native';
import { COLORS, SIZES } from '../constants/theme';

// Must match `otp_length` under [auth.email] in supabase/config.toml AND the
// cloud project's Authentication -> Sign In / Providers -> Email -> Email OTP
// Length. Supabase defaults vary by when a project was provisioned (6 or 8),
// and a mismatch is silent: the emailed code simply won't fit the boxes and
// the user can never submit.
const CODE_LENGTH = 6;

type Props = {
  value: string[];
  onChange: (next: string[]) => void;
  /** Ref to the first box so a parent can refocus after a resend. */
  firstInputRef?: React.MutableRefObject<TextInput | null>;
};

// One native field receives the whole code. The slots are presentation only.
export default function CodeInput({ value, onChange, firstInputRef }: Props) {
  const digits = value.join('');
  return (
    <View style={styles.row}>
      {value.map((digit, index) => (
        <Text
          key={index}
          accessible={false}
          style={[styles.box, digit ? styles.boxFilled : null]}
        >
          {digit}
        </Text>
      ))}
      <TextInput
        ref={firstInputRef}
        accessibilityLabel="Six-digit verification code"
        style={[StyleSheet.absoluteFill, { color: 'transparent' }]}
        caretHidden
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        keyboardType="number-pad"
        maxLength={CODE_LENGTH}
        value={digits}
        onChangeText={text => onChange(text.replace(/[^0-9]/g, '').padEnd(CODE_LENGTH).split('').map(c => c.trim()))}
      />
    </View>
  );
}

export const emptyCode = () => Array(CODE_LENGTH).fill('');
export const isCodeFilled = (code: string[]) => /^\d{6}$/.test(code.join(''));

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 16,
  },
  box: {
    flex: 1,
    maxWidth: 46,
    textAlign: 'center',
    lineHeight: 58,
    height: 60,
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    borderRadius: SIZES.borderRadiusSm,
    fontSize: SIZES.xl,
    fontWeight: '700',
    color: COLORS.text,
    backgroundColor: COLORS.white,
  },
  boxFilled: {
    borderColor: COLORS.primary,
    backgroundColor: '#F8F3FF',
  },
});
