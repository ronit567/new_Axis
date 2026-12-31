import { errorMessage } from '../lib/errors';
import { useState } from 'react';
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
import { COLORS } from '../constants/theme';
import { authStyles } from '../components/layout/authStyles';
import InputField from '../components/InputField';
import AxisWordmark from '../components/AxisWordmark';
import PrimaryButton from '../components/PrimaryButton';
import { RootStackParamList } from '../types';
import { useAuth } from '../context/AuthContext';
import { haptics } from '../lib/haptics';
import HeaderIconButton from '../components/layout/HeaderIconButton';

type Props = NativeStackScreenProps<RootStackParamList, 'SignIn'>;

export default function SignInScreen({ navigation }: Props) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSignIn = async () => {
    if (submitting) return;
    haptics.impact();
    setSubmitting(true);
    try {
      await signIn(email.trim(), password);
    } catch (e) {
      Alert.alert(
        'Sign in failed',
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
            plain
            icon="chevron-back"
            onPress={() => navigation.goBack()}
            accessibilityLabel="Go back"
            color={COLORS.text}
            size={22}
            style={styles.backBtn}
          />

          <View style={styles.signInBrand}><AxisWordmark /></View>
          <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={1.45}>Welcome back</Text>
          <Text style={styles.subtitle}>Sign in to your Axis account.</Text>

          <View style={styles.form}>
            <InputField
              label="Western email"
              value={email}
              onChangeText={setEmail}
              placeholder="userid@uwo.ca"
              keyboardType="email-address"
            />
            <InputField
              label="Password"
              value={password}
              onChangeText={setPassword}
              placeholder="Enter your password"
              secureTextEntry
            />

            <TouchableOpacity
              style={styles.forgotRow}
              onPress={() => navigation.navigate('ForgotPassword')}
              accessibilityRole="button"
            >
              <Text style={styles.link}>Forgot password?</Text>
            </TouchableOpacity>

            <PrimaryButton
              title="Sign in"
              onPress={handleSignIn}
              loading={submitting}
            />
          </View>

          <View style={styles.footer}>
            <Text style={styles.note}>New to Axis? </Text>
            <TouchableOpacity
              onPress={() => navigation.navigate('CreateAccount')}
              accessibilityRole="button"
            >
              <Text style={styles.link}>Create account</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  ...authStyles,
  signInBrand: { alignSelf: 'flex-start', marginBottom: 12 },
  forgotRow: { alignSelf: 'flex-end', paddingVertical: 10, marginTop: -12, marginBottom: 12 },
});
