import { Animated, View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS } from '../constants/theme';
import PressableScale from './PressableScale';

type Props = {
  progress: Animated.Value;
  collapsed: boolean;
  firstName: string;
  unreadCount: number;
  onSavedPress: () => void;
  onBellPress: () => void;
  onSignInPress?: () => void;
};

export default function GreetingRow({
  progress, collapsed, firstName, unreadCount, onSavedPress, onBellPress, onSignInPress,
}: Props) {
  // The purple block moves up 36pt. Counter that by 24pt to keep the
  // actions centred in the remaining 44pt strip.
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 24] });
  const lift = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 10] });
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] });
  const opacity = progress.interpolate({ inputRange: [0, 0.7], outputRange: [1, 0], extrapolate: 'clamp' });
  return (
    <Animated.View style={[styles.header, { transform: [{ translateY }] }]}>
      <View style={styles.copy}>
        <Animated.Text
          accessibilityRole="header"
          style={[styles.greeting, { transform: [{ translateY: lift }, { scale }] }]}
          maxFontSizeMultiplier={1.15}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {onSignInPress ? 'Hi there' : firstName ? `Hi, ${firstName}` : 'Hi'}
        </Animated.Text>
        <Animated.Text
          accessibilityElementsHidden={collapsed}
          importantForAccessibility={collapsed ? 'no-hide-descendants' : 'auto'}
          style={[styles.location, { opacity }]}
          maxFontSizeMultiplier={1.15}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          Western University, London
        </Animated.Text>
      </View>
      {onSignInPress ? (
        <PressableScale style={styles.signIn} onPress={onSignInPress} accessibilityRole="button">
          <Text style={styles.signInText} maxFontSizeMultiplier={1.3}>Sign in</Text>
        </PressableScale>
      ) : (
        <>
          <PressableScale
            style={styles.action}
            onPress={onSavedPress}
            accessibilityRole="button"
            accessibilityLabel="Saved"
          >
            <Ionicons name="heart-outline" size={25} color={COLORS.white} />
          </PressableScale>
          <PressableScale
            style={styles.action}
            onPress={onBellPress}
            accessibilityRole="button"
            accessibilityLabel={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
          >
            <Ionicons name="notifications-outline" size={25} color={COLORS.white} />
            {unreadCount > 0 && <View style={styles.dot} />}
          </PressableScale>
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  header: {
    height: 68, flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 10,
  },
  copy: { flex: 1 },
  greeting: {
    transformOrigin: 'left center',
    fontFamily: FONTS.bold, fontSize: 27, lineHeight: 32, letterSpacing: -0.54, color: COLORS.white,
  },
  location: { fontSize: 15, lineHeight: 20, color: 'rgba(255,255,255,0.8)' },
  signIn: { height: 44, paddingHorizontal: 10, justifyContent: 'center' },
  signInText: { color: COLORS.white, fontWeight: '600', fontSize: 16 },
  action: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: {
    position: 'absolute', right: 9, top: 8, width: 12, height: 12, borderRadius: 6,
    borderWidth: 2, borderColor: '#56298A', backgroundColor: '#E0314B',
  },
});
