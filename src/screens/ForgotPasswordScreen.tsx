import { errorMessage } from '../lib/errors';
import { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import Screen from '../components/layout/Screen';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import InputField from '../components/InputField';
import PrimaryButton from '../components/PrimaryButton';
import { RootStackParamList } from '../types';
import { useAuth } from '../context/AuthContext';
import { isWesternEmail } from '../lib/email';
import HeaderIconButton from '../components/layout/HeaderIconButton';

type Props = NativeStackScreenProps<RootStackParamList, 'ForgotPassword'>;

export default function ForgotPasswordScreen({ navigation }: Props) {
  const { requestPasswordReset, user, signupReturn, clearSignupReturn } = useAuth();
  const [enteredEmail, setEmail] = useState(signupReturn?.screen === 'ForgotPassword' ? signupReturn.email : '');
  useEffect(() => { if (signupReturn) clearSignupReturn(); }, [signupReturn, clearSignupReturn]);
  const email = user ? user.email ?? '' : enteredEmail;
  const [submitting, setSubmitting] = useState(false);

  const trimmed = email.trim();
  const canSubmit = !!trimmed && isWesternEmail(trimmed);

  const handleSend = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    try {
      await requestPasswordReset(trimmed);
      // Advance regardless of whether that address has an account. Supabase
      // stays silent on unknown emails on purpose, and branching here would
      // leak which addresses are registered — the whole point of that silence.
      navigation.navigate('ResetPassword', { email: trimmed });
    } catch (e) {
      Alert.alert(
        "Couldn't send the code",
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
          <HeaderIconButton
            icon="chevron-back"
            onPress={() => navigation.goBack()}
            accessibilityLabel="Go back"
            color={COLORS.text}
            size={22}
            style={styles.backBtn}
          />

          <Text style={styles.title}>Reset your password</Text>
          <Text style={styles.subtitle}>
            {user
              ? "We'll send a 6-digit code to your Western email to change your password."
              : "Enter your Western email and we'll send you a 6-digit code to set a new password."}
          </Text>

          <View style={styles.form}>
            {user ? <Text>{email}</Text> : (
              <InputField
                label="Western email"
                value={email}
                onChangeText={setEmail}
                placeholder="yourname@uwo.ca"
                keyboardType="email-address"
                hint={
                  email.length > 4 && !isWesternEmail(email)
                    ? 'Use your @uwo.ca or @alumni.uwo.ca email.'
                    : undefined
                }
                hintType={email.length > 4 && !isWesternEmail(email) ? 'error' : 'info'}
              />
            )}

            <PrimaryButton
              title="Send code"
              onPress={handleSend}
              disabled={!canSubmit}
              loading={submitting}
              style={styles.sendBtn}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 20,
    paddingBottom: 40,
  },
  // Size, shape and tint come from HeaderIconButton, the same control every
  // other header uses; this only positions it.
  backBtn: {
    alignSelf: 'flex-start',
    marginBottom: 32,
  },
  title: {
    fontSize: SIZES.xxl,
    fontFamily: FONTS.bold,
    color: COLORS.text,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: SIZES.base,
    color: COLORS.textSecondary,
    marginBottom: 32,
    lineHeight: 21,
  },
  form: { flex: 1 },
  sendBtn: { marginTop: 8 },
});
