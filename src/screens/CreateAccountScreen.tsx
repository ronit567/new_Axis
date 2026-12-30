import { errorMessage } from '../lib/errors';
import { LIMITS } from '../constants/limits';
import { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import Screen from '../components/layout/Screen';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import InputField from '../components/InputField';
import PrimaryButton from '../components/PrimaryButton';
import StepHeader from '../components/StepHeader';
import { RootStackParamList } from '../types';
import { useAuth } from '../context/AuthContext';
import { isWesternEmail } from '../lib/email';
import { isPasswordAcceptable, PASSWORD_HINT, passwordProblem } from '../lib/password';
import { haptics } from '../lib/haptics';

type Props = NativeStackScreenProps<RootStackParamList, 'CreateAccount'>;

export default function CreateAccountScreen({ navigation }: Props) {
  const { signUp, signupReturn, clearSignupReturn } = useAuth();
  const initial = signupReturn?.screen === 'CreateAccount' ? signupReturn.form() : undefined;
  const [fullName, setFullName] = useState(initial?.fullName ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [password, setPassword] = useState(initial?.password ?? '');
  const [confirmPassword, setConfirmPassword] = useState(initial?.password ?? '');
  const [agreed, setAgreed] = useState(!!initial?.password);
  useEffect(() => { if (signupReturn) clearSignupReturn(); }, [signupReturn, clearSignupReturn]);
  const [submitting, setSubmitting] = useState(false);

  const passwordsMatch = password === confirmPassword;
  // Undefined until they have typed something, so the field opens with the
  // requirements rather than an error against an empty box.
  const passwordIssue = password.length > 0 ? passwordProblem(password) : undefined;

  const canContinue =
    fullName.trim() &&
    email.trim() &&
    isPasswordAcceptable(password) &&
    confirmPassword.trim() &&
    passwordsMatch &&
    agreed &&
    isWesternEmail(email.trim());

  const handleContinue = async () => {
    if (!canContinue || submitting) return;
    haptics.impact();
    const trimmedEmail = email.trim();
    setSubmitting(true);
    try {
      const result = await signUp(trimmedEmail, password, fullName.trim());
      if (result === 'exists') {
        Alert.alert(
          'Account already exists',
          'An account with this email already exists. Try signing in instead.',
        );
        return;
      }
    } catch (e) {
      Alert.alert(
        'Sign up failed',
        errorMessage(e, 'Please try again.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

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
          <StepHeader currentStep={1} totalSteps={3} onBack={() => navigation.goBack()} />

          <Text style={styles.stepLabel}>Step 1 of 3</Text>
          <Text style={styles.title}>Create your account</Text>
          <Text style={styles.subtitle}>Use your Western email so we can verify you.</Text>

          <View style={styles.form}>
            <InputField
              label="Full name"
              value={fullName}
              maxLength={LIMITS.name}
              onChangeText={setFullName}
              placeholder="Ronit Sharma"
              autoCapitalize="words"
            />
            <InputField
              label="Western email"
              value={email}
              onChangeText={setEmail}
              placeholder="rsharma42@uwo.ca"
              keyboardType="email-address"
              hint={
                email.length > 4
                  ? isWesternEmail(email)
                    ? 'Western email accepted.'
                    : 'Use your @uwo.ca or @alumni.uwo.ca email.'
                  : undefined
              }
              hintType={email.length > 4 ? (isWesternEmail(email) ? 'success' : 'error') : 'info'}
            />
            <InputField
              label="Password"
              value={password}
              onChangeText={setPassword}
              placeholder="Create a password"
              secureTextEntry
              hint={passwordIssue ?? PASSWORD_HINT}
              hintType={passwordIssue ? 'error' : 'info'}
            />
            <InputField
              label="Confirm password"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Re-enter your password"
              secureTextEntry
              hint={
                confirmPassword.length > 0
                  ? passwordsMatch
                    ? 'Passwords match.'
                    : 'Passwords do not match.'
                  : undefined
              }
              hintType={
                confirmPassword.length > 0 ? (passwordsMatch ? 'success' : 'error') : 'info'
              }
            />

            <View style={styles.checkboxRow}>
              <TouchableOpacity
                style={styles.checkboxHit}
                onPress={() => setAgreed(!agreed)}
                activeOpacity={0.8}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: agreed }}
                accessibilityLabel="I am at least 16 and agree to the Terms, Privacy Policy and Community Guidelines"
              >
                <View style={[styles.checkbox, agreed ? styles.checkboxChecked : null]}>
                  {agreed && (
                    <Ionicons name="checkmark" size={13} color={COLORS.white} />
                  )}
                </View>
              </TouchableOpacity>
              {/* The label sits outside the checkbox's Touchable on purpose: a
                  nested <Text onPress> overrides its parent *Text* handler, but
                  not a wrapping TouchableOpacity — so leaving it inside would
                  have toggled the checkbox while opening the document. */}
              <Text style={styles.checkboxLabel} onPress={() => setAgreed(!agreed)}>
                I am at least 16 and agree to the{' '}
                <Text
                  style={styles.link}
                  onPress={() => navigation.navigate('TermsOfService')}
                >
                  Terms
                </Text>
                ,{' '}
                <Text
                  style={styles.link}
                  onPress={() => navigation.navigate('PrivacyPolicy')}
                >
                  Privacy Policy
                </Text>
                {' '}and{' '}
                <Text
                  style={styles.link}
                  onPress={() => navigation.navigate('CommunityGuidelines')}
                >
                  Community Guidelines
                </Text>
              </Text>
            </View>

            <PrimaryButton
              title="Continue"
              onPress={handleContinue}
              disabled={!canContinue}
              loading={submitting}
              style={styles.continueBtn}
            />
          </View>

          <View style={styles.footer}>
            <Text style={styles.footerText}>Already have an account? </Text>
            <TouchableOpacity
              onPress={() => navigation.navigate('SignIn')}
              accessibilityRole="button"
            >
              <Text style={styles.footerLink}>Sign in</Text>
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
  },
  stepLabel: {
    fontSize: SIZES.xs,
    color: COLORS.textMuted,
    marginBottom: 6,
    fontWeight: '500',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  title: {
    fontSize: SIZES.xxl,
    fontFamily: FONTS.bold,
    color: COLORS.text,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: SIZES.base,
    lineHeight: 21,
    color: COLORS.textSecondary,
    marginBottom: 28,
  },
  form: {
    flex: 1,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 4,
    marginBottom: 24,
    gap: 10,
  },
  checkboxHit: {
    paddingRight: 2,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    flexShrink: 0,
  },
  checkboxChecked: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: SIZES.sm,
    color: COLORS.textSecondary,
    lineHeight: 18,
  },
  link: {
    color: COLORS.primary,
    fontWeight: '600',
  },
  continueBtn: {
    marginTop: 4,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 32,
  },
  footerText: {
    color: COLORS.textSecondary,
    fontSize: SIZES.md,
  },
  footerLink: {
    color: COLORS.primary,
    fontSize: SIZES.md,
    fontWeight: '600',
  },
});
