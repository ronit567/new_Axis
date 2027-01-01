import { useEffect, useRef } from 'react';
import { Animated, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { RootStackParamList } from '../types';
import { CURVE, DURATION, STAGGER, timing } from '../constants/motion';
import { COLORS, FONTS } from '../constants/theme';
import Screen from '../components/layout/Screen';
import PressableScale from '../components/PressableScale';
import PrimaryButton from '../components/PrimaryButton';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { haptics } from '../lib/haptics';
import { useAuth } from '../context/AuthContext';

type Props = NativeStackScreenProps<RootStackParamList, 'Welcome'>;

export default function WelcomeScreen({ navigation }: Props) {
  const { browseAsGuest } = useAuth();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const headline = useRef(new Animated.Value(0)).current;
  const actions = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduced) {
      headline.setValue(1);
      actions.setValue(1);
      return;
    }
    const entrance = Animated.stagger(STAGGER.step, [
      Animated.timing(headline, { toValue: 1, ...timing(DURATION.base, CURVE.enter) }),
      Animated.timing(actions, { toValue: 1, ...timing(DURATION.fast, CURVE.enter) }),
    ]);
    entrance.start();
    return () => entrance.stop();
  }, [actions, headline, reduced]);

  const horizontalInsets = {
    paddingLeft: insets.left + 22,
    paddingRight: insets.right + 22,
  };

  return (
    <Screen background="none" statusBar="light" edges={[]} fullWidth style={styles.screen}>
      <LinearGradient
        colors={['#7846A3', COLORS.primary, '#32154D']}
        locations={[0, 0.38, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.85, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <ScrollView
        contentContainerStyle={[styles.page, { paddingTop: insets.top }]}
        contentInsetAdjustmentBehavior="never"
        alwaysBounceVertical={false}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.column, styles.hero, horizontalInsets]}>
          <Animated.View style={[styles.intro, !reduced && {
            opacity: headline.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }),
            transform: [{ translateY: headline.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
          }]}>
            <View accessible accessibilityRole="header" accessibilityLabel="Axis">
              <Image
                source={require('../../assets/axis-welcome-wordmark.svg')}
                style={styles.wordmark}
                contentFit="contain"
                accessible={false}
              />
            </View>
            <Text style={styles.subtitle}>
              Buy, sell &amp; trade with verified Western students, right on campus.
            </Text>
          </Animated.View>
        </View>

        <View style={styles.panel}>
          <Animated.View style={[
            styles.column, styles.actions, horizontalInsets,
            { paddingBottom: insets.bottom + 14 },
            !reduced && { opacity: actions.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) },
          ]}>
            <View style={styles.trust}>
              <Ionicons name="shield-checkmark-outline" size={16} color={styles.trustLabel.color} accessible={false} />
              <Text style={styles.trustLabel}>Verified Western students only</Text>
            </View>
            <PrimaryButton title="Create account" onPress={() => navigation.navigate('CreateAccount')} />
            <PressableScale
              style={styles.signIn}
              onPress={() => { haptics.tap(); navigation.navigate('SignIn'); }}
              accessibilityRole="button"
            >
              <Text style={styles.signInLabel}>Sign in</Text>
            </PressableScale>
            <PressableScale
              style={styles.browse}
              onPress={() => { haptics.tap(); browseAsGuest(); }}
              accessibilityRole="button"
            >
              <Text style={styles.link}>Browse without an account</Text>
            </PressableScale>
            <Text style={styles.notice}>Not affiliated with Western University</Text>
          </Animated.View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: COLORS.primary },
  page: { flexGrow: 1 },
  column: { width: '100%', maxWidth: 510, alignSelf: 'center' },
  hero: { flexGrow: 1, minHeight: 250, justifyContent: 'center', paddingTop: 24, paddingBottom: 38 },
  intro: { alignItems: 'center', gap: 24 },
  wordmark: { width: 199, aspectRatio: 220 / 82 },
  subtitle: { color: COLORS.primaryTint, fontSize: 16, lineHeight: 23, maxWidth: 285, textAlign: 'center' },
  panel: {
    borderTopLeftRadius: 28, borderTopRightRadius: 28, borderCurve: 'continuous',
    backgroundColor: COLORS.white,
  },
  actions: { paddingTop: 22, alignItems: 'center' },
  trust: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 15 },
  trustLabel: { color: COLORS.textSecondary, fontSize: 13, fontFamily: FONTS.semibold, flexShrink: 1, textAlign: 'center' },
  signIn: {
    width: '100%', minHeight: 48, marginTop: 9, borderRadius: 18, borderCurve: 'continuous',
    borderWidth: 1, borderColor: COLORS.primaryBorder, justifyContent: 'center',
    alignItems: 'center', paddingHorizontal: 16, paddingVertical: 11,
  },
  signInLabel: { fontSize: 15, fontFamily: FONTS.semibold, color: COLORS.primary, textAlign: 'center' },
  browse: { minHeight: 52, paddingHorizontal: 8, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' },
  link: { fontSize: 14, fontFamily: FONTS.semibold, color: COLORS.primary, textAlign: 'center' },
  notice: { color: COLORS.textSecondary, fontSize: 12, textAlign: 'center', marginTop: 3 },
});
