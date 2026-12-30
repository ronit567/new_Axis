import { SignupReplyLost } from '../context/useSignup';
import { errorMessage } from '../lib/errors';
import { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Alert,
} from 'react-native';
import Screen from '../components/layout/Screen';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import InputField from '../components/InputField';
import { isPasswordAcceptable, PASSWORD_HINT } from '../lib/password';
import PrimaryButton from '../components/PrimaryButton';
import StepHeader from '../components/StepHeader';
import CodeInput, { emptyCode, isCodeFilled } from '../components/CodeInput';
import { RootStackParamList } from '../types';
import { useAuth } from '../context/AuthContext';
import { haptics } from '../lib/haptics';

type Props = NativeStackScreenProps<RootStackParamList, 'VerifyEmail'>;

const RESEND_COOLDOWN_SECONDS = 60;

export default function VerifyEmailScreen({ route }: Props) {
  const { verifyOtp, resend, signup, cancelSignup } = useAuth();
  const email = route.params.email;
  const confirmed = signup?.confirmed;
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState<string[]>(emptyCode());
  const [countdown, setCountdown] = useState(RESEND_COOLDOWN_SECONDS);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const firstBoxRef = useRef<TextInput | null>(null);

  useEffect(() => {
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown(c => c - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [countdown]);

  const cancel = () => {
    if (submitting || resending) return;
    void cancelSignup().catch(e => Alert.alert("Couldn't close sign-up", errorMessage(e)));
  };
  const handleVerify = async () => {
    if (!isFilled || submitting) return;
    haptics.impact();
    setSubmitting(true);
    try {
      await verifyOtp(email, code.join(''), signup?.needsPassword ? password : undefined);
    } catch (e) {
      if (e instanceof SignupReplyLost) {
        Alert.alert('Check your account', e.message, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Forgot password', onPress: () => {
            void cancelSignup('recover').catch(error => Alert.alert("Couldn't close sign-up", errorMessage(error)));
          } },
        ]);
        return;
      }
      Alert.alert(
        'Verification failed',
        errorMessage(e, 'Please try again.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (resending) return;
    setResending(true);
    try {
      await resend(email);
      setCountdown(RESEND_COOLDOWN_SECONDS);
      setCode(emptyCode());
      firstBoxRef.current?.focus();
    } catch (e) {
      Alert.alert(
        'Resend failed',
        errorMessage(e, 'Please try again.'),
      );
    } finally {
      setResending(false);
    }
  };

  const isFilled = (confirmed || isCodeFilled(code)) &&
    (!signup?.needsPassword || (isPasswordAcceptable(password) && password === confirmPassword));
  const formattedTime = `${Math.floor(countdown / 60)}:${String(countdown % 60).padStart(2, '0')}`;

  return (
    <Screen background="surface">
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <StepHeader currentStep={2} totalSteps={3} onBack={cancel} />

          <Text style={styles.stepLabel}>Step 2 of 3</Text>

          <View style={styles.iconWrapper}>
            <Ionicons name="mail-outline" size={32} color={COLORS.primary} />
          </View>

          {confirmed ? (
            <Text style={styles.title}>Finish setting up your account</Text>
          ) : (
            <>
              <Text style={styles.title}>Check your inbox</Text>
              <Text style={styles.subtitle}>
                We sent a 6-digit code to{'\n'}
                <Text style={styles.emailHighlight}>{email}</Text>
              </Text>

              <CodeInput value={code} onChange={setCode} firstInputRef={firstBoxRef} />

              <TouchableOpacity
                style={styles.resendRow}
                onPress={!submitting && countdown === 0 ? handleResend : undefined}
                activeOpacity={countdown === 0 ? 0.7 : 1}
                accessibilityRole="button"
                accessibilityState={{ disabled: countdown > 0 }}
              >
                <Text style={styles.resendText}>
                  Resend code in{' '}
                  <Text style={[styles.timerText, countdown === 0 ? styles.resendActive : null]}>
                    {countdown === 0 ? 'Resend now' : formattedTime}
                  </Text>
                </Text>
              </TouchableOpacity>
            </>
          )}

          {signup?.needsPassword && (
            <View style={{ width: '100%' }}>
              <InputField
                label="Choose a password"
                secureTextEntry
                value={password}
                onChangeText={setPassword}
                hint={PASSWORD_HINT}
              />
              <InputField
                label="Confirm password"
                secureTextEntry
                value={confirmPassword}
                onChangeText={setConfirmPassword}
              />
            </View>
          )}

          <PrimaryButton
            title={confirmed ? (signup.needsPassword ? 'Set password' : 'Retry') : 'Verify & continue'}
            onPress={handleVerify}
            disabled={!isFilled || resending}
            loading={submitting}
            style={styles.verifyBtn}
          />

          <View style={styles.wrongEmailRow}>
            {!confirmed && <Text style={styles.wrongEmailText}>Wrong email? </Text>}
            <TouchableOpacity
              onPress={cancel}
              accessibilityRole="button"
            >
              <Text style={styles.changeLink}>{confirmed ? 'Sign out' : 'Change it'}</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.white,
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 20,
    paddingBottom: 40,
    alignItems: 'center',
  },
  stepLabel: {
    fontSize: SIZES.xs,
    color: COLORS.textMuted,
    marginBottom: 24,
    fontWeight: '500',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    alignSelf: 'flex-start',
  },
  iconWrapper: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: COLORS.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  title: {
    fontSize: SIZES.xxl,
    fontFamily: FONTS.bold,
    color: COLORS.text,
    marginBottom: 10,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: SIZES.base,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 32,
  },
  emailHighlight: {
    color: COLORS.text,
    fontWeight: '600',
  },
  resendRow: {
    marginBottom: 32,
  },
  resendText: {
    fontSize: SIZES.md,
    color: COLORS.textSecondary,
  },
  timerText: {
    color: COLORS.primary,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  resendActive: {
    textDecorationLine: 'underline',
  },
  verifyBtn: {
    width: '100%',
    marginBottom: 20,
  },
  wrongEmailRow: {
    flexDirection: 'row',
    justifyContent: 'center',
  },
  wrongEmailText: {
    fontSize: SIZES.md,
    color: COLORS.textSecondary,
  },
  changeLink: {
    fontSize: SIZES.md,
    color: COLORS.primary,
    fontWeight: '600',
  },
});
