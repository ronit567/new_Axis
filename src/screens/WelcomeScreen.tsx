import { useEffect, useRef } from 'react';
import { Animated, Image, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RootStackParamList } from '../types';
import { COLORS, SIZES, FONTS, GRADIENTS } from '../constants/theme';
import Screen from '../components/layout/Screen';
import PressableScale from '../components/PressableScale';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { haptics } from '../lib/haptics';
import { useAuth } from '../context/AuthContext';

// Height over width of assets/cap.png.
const CAP_RATIO = 756 / 1120;
const SOFT_WHITE = 'rgba(255,255,255,0.82)';

type Props = NativeStackScreenProps<RootStackParamList, 'Welcome'>;

export default function WelcomeScreen({ navigation }: Props) {
  const { browseAsGuest } = useAuth();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Sized by height too, so the buttons still fit on a short phone.
  const capWidth = Math.min(width * 0.84, height * 0.39);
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
    <Screen background="none" statusBar="light" edges={[]} fullWidth>
      <LinearGradient
        colors={GRADIENTS.primaryRadiant}
        start={{ x: 0.3, y: 0 }}
        end={{ x: 0.7, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <ScrollView
        contentContainerStyle={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom + 8 }]}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
      >
        <Animated.View style={[styles.intro, appear(intro)]}>
          <Image
            source={require('../../assets/cap.png')}
            style={[styles.cap, { width: capWidth, height: capWidth * CAP_RATIO }]}
            accessible={false}
          />
          <Text accessibilityRole="header" style={styles.brand} maxFontSizeMultiplier={1.4}>Axis</Text>
          <Text style={styles.tagline}>Buy, sell &amp; trade with verified Western students — right on campus.</Text>
        </Animated.View>

        <Animated.View style={[styles.actions, appear(actions)]}>
          <View style={styles.verified}>
            <Ionicons name="shield-checkmark-outline" size={16} color={SOFT_WHITE} />
            <Text style={styles.note}>Verified Western students only</Text>
          </View>
          <PressableScale
            style={[styles.button, styles.create]}
            onPress={() => {
              haptics.impact();
              navigation.navigate('CreateAccount');
            }}
            accessibilityRole="button"
          >
            <Text style={[styles.buttonText, styles.createText]}>Create account</Text>
          </PressableScale>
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
            <Text style={styles.buttonText}>Browse without an account</Text>
          </PressableScale>
          <Text style={styles.note}>Not affiliated with Western University</Text>
        </Animated.View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: 20 },
  intro: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 24 },
  cap: { opacity: 0.2, marginBottom: 32 },
  brand: { fontSize: 64, fontFamily: FONTS.extraBold, color: COLORS.white, letterSpacing: -2, marginBottom: 8 },
  tagline: { maxWidth: 310, fontSize: SIZES.base, color: SOFT_WHITE, lineHeight: 22, textAlign: 'center' },
  actions: { width: '100%', alignSelf: 'center', maxWidth: 440, gap: 10 },
  verified: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 4 },
  note: { flexShrink: 1, fontSize: SIZES.md, color: SOFT_WHITE, textAlign: 'center' },
  button: {
    minHeight: SIZES.buttonHeight, alignItems: 'center', justifyContent: 'center', paddingVertical: 10,
    borderRadius: SIZES.borderRadius,
  },
  create: { backgroundColor: COLORS.white },
  createText: { color: COLORS.primary },
  signIn: { backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' },
  buttonText: { fontSize: SIZES.base, fontFamily: FONTS.semibold, color: COLORS.white, textAlign: 'center' },
});
