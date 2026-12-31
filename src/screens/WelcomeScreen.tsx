import { useEffect, useRef } from 'react';
import { Animated, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { RootStackParamList } from '../types';
import { CURVE, DURATION, STAGGER, timing } from '../constants/motion';
import { COLORS, FONTS } from '../constants/theme';
import AxisWordmark from '../components/AxisWordmark';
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

  return (
    <Screen background="none" statusBar="light" edges={[]} fullWidth style={styles.screen}>
      <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
        <View style={[
          styles.column, styles.hero,
          { paddingTop: insets.top + 8, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 },
        ]}>
          <View style={styles.top}>
            <AxisWordmark inverted />
            <PressableScale
              style={styles.signIn}
              onPress={() => { haptics.tap(); navigation.navigate('SignIn'); }}
              accessibilityRole="button"
            >
              <Text style={styles.signInLabel}>Sign in</Text>
            </PressableScale>
          </View>
          <View style={styles.intro}>
            <Animated.View style={!reduced && {
              opacity: headline.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }),
              transform: [{ translateY: headline.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
            }}>
              <Text style={styles.campusLabel}>Western University</Text>
              <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={1.35}>
                {'Good finds.\n'}
                <Text style={styles.titleAccent}>Right on campus.</Text>
              </Text>
              <Text style={styles.subtitle}>Buy, sell and trade with verified Western students.</Text>
            </Animated.View>
          </View>
        </View>
        <Animated.View style={[
          styles.column, styles.actions,
          { paddingBottom: insets.bottom + 10, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 },
          !reduced && { opacity: actions.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) },
        ]}>
          <PrimaryButton inverted title="Create account" onPress={() => navigation.navigate('CreateAccount')} />
          <PressableScale
            style={styles.browse}
            onPress={() => { haptics.tap(); browseAsGuest(); }}
            accessibilityRole="button"
            accessibilityLabel="Browse without an account"
          >
            <Text style={styles.link}>Browse without an account</Text>
            <Ionicons name="arrow-forward" size={17} color={COLORS.primaryTint} />
          </PressableScale>
          <Text style={styles.notice}>Not affiliated with Western University</Text>
        </Animated.View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: COLORS.primary },
  page: { flexGrow: 1 },
  column: { width: '100%', maxWidth: 510, alignSelf: 'center' },
  hero: { flexGrow: 1 },
  top: { minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  signIn: { minHeight: 44, justifyContent: 'center', paddingLeft: 10 },
  signInLabel: { fontSize: 15, fontFamily: FONTS.semibold, color: COLORS.white },
  intro: { flexGrow: 1, justifyContent: 'center', paddingTop: 26, paddingBottom: 56 },
  campusLabel: {
    paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.primaryBorder,
    fontSize: 13, fontFamily: FONTS.semibold, color: COLORS.primaryTint, letterSpacing: 0.35,
  },
  title: {
    maxWidth: 320, marginTop: 24, fontSize: 50, lineHeight: 51, letterSpacing: -2.6,
    fontFamily: FONTS.extraBold, color: COLORS.white,
  },
  titleAccent: { color: COLORS.primaryBorder },
  subtitle: { maxWidth: 285, marginTop: 16, fontSize: 16, lineHeight: 23, color: COLORS.primaryTint },
  actions: { gap: 4, paddingTop: 21, alignItems: 'center' },
  browse: { minHeight: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  link: { fontSize: 15, fontFamily: FONTS.semibold, color: COLORS.primaryTint, flexShrink: 1, textAlign: 'center' },
  notice: { color: COLORS.primaryBorder, fontSize: 12, textAlign: 'center' },
});
