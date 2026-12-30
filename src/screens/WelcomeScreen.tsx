import { useEffect, useRef } from 'react';
import { Animated, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { RootStackParamList } from '../types';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import Screen from '../components/layout/Screen';
import PressableScale from '../components/PressableScale';
import PrimaryButton from '../components/PrimaryButton';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { haptics } from '../lib/haptics';
import { useAuth } from '../context/AuthContext';

type Props = NativeStackScreenProps<RootStackParamList, 'Welcome'>;

export default function WelcomeScreen({ navigation }: Props) {
  const { browseAsGuest } = useAuth();
  const reduced = useReducedMotion();
  const intro = useRef(new Animated.Value(0)).current;
  const actions = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const entrance = Animated.stagger(reduced ? 0 : 100, [intro, actions].map(value =>
      Animated.timing(value, { toValue: 1, duration: 240, useNativeDriver: true }),
    ));
    entrance.start();
    return () => entrance.stop();
  }, [intro, actions, reduced]);

  const appear = (value: Animated.Value) => ({
    opacity: value,
    transform: reduced ? [] : [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
  });

  return (
    <Screen background="surface" edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
        <Animated.View style={[styles.intro, appear(intro)]}>
          <Image source={require('../../Logo.png')} style={styles.logo} resizeMode="contain" />
          <Text accessibilityRole="header" style={styles.brand}>Axis</Text>
          <Text style={styles.tagline}>Buy, sell &amp; trade with verified Western students — right on campus.</Text>
        </Animated.View>

        <Animated.View style={[styles.actions, appear(actions)]}>
          <View style={styles.verified}>
            <Ionicons name="shield-checkmark-outline" size={18} color={COLORS.textSecondary} />
            <Text style={styles.note}>Verified Western students only</Text>
          </View>
          <PrimaryButton title="Create account" onPress={() => navigation.navigate('CreateAccount')} />
          <PressableScale
            style={[styles.button, styles.signIn]}
            onPress={() => {
              haptics.tap();
              navigation.navigate('SignIn');
            }}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Sign in</Text>
          </PressableScale>
          <PressableScale
            style={styles.button}
            onPress={() => {
              haptics.tap();
              browseAsGuest();
            }}
            accessibilityRole="button"
          >
            <Text style={[styles.buttonText, styles.link]}>Browse without an account</Text>
          </PressableScale>
          <Text style={styles.note}>Not affiliated with Western University</Text>
        </Animated.View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: 16 },
  intro: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40 },
  logo: { width: 100, height: 86 },
  brand: { fontSize: SIZES.xxl, fontFamily: FONTS.extraBold, color: COLORS.text, marginBottom: 12 },
  tagline: { maxWidth: 300, fontSize: SIZES.lg, color: COLORS.textSecondary, lineHeight: 24, textAlign: 'center' },
  actions: { width: '100%', alignSelf: 'center', maxWidth: 440, gap: 10 },
  verified: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 },
  note: { flexShrink: 1, fontSize: SIZES.md, color: COLORS.textSecondary, textAlign: 'center' },
  button: { minHeight: SIZES.buttonHeight, alignItems: 'center', justifyContent: 'center', paddingVertical: 10 },
  signIn: { backgroundColor: COLORS.surfaceAlt, borderRadius: SIZES.borderRadius },
  buttonText: { fontSize: SIZES.base, fontFamily: FONTS.semibold, color: COLORS.text, textAlign: 'center' },
  link: { color: COLORS.primary },
});
