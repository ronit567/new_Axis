import { Animated, View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import Avatar from './Avatar';
import PressableScale from './PressableScale';

type Props = {
  progress: Animated.Value;
  collapsed: boolean;
  firstName: string;
  avatarUrl?: string | null;
  initials?: string;
  unreadCount: number;
  onSavedPress: () => void;
  onBellPress: () => void;
  onSignInPress?: () => void;
};

export default function GreetingRow({
  progress, collapsed, firstName, avatarUrl, initials = '', unreadCount,
  onSavedPress, onBellPress, onSignInPress,
}: Props) {
  // The purple block moves up 36pt. Counter that by 24pt to keep the
  // actions centred in the remaining 44pt strip.
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 24] });
  const lift = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 9] });
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.86] });
  // The picture shrinks to 30pt in the strip, and the name closes the gap.
  const avatarScale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 30 / AVATAR] });
  const closeUp = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 30 - AVATAR] });
  const actionScale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.82] });
  const opacity = progress.interpolate({ inputRange: [0, 0.7], outputRange: [1, 0], extrapolate: 'clamp' });
  return (
    <Animated.View style={[styles.header, { transform: [{ translateY }] }]}>
      <Animated.View style={[styles.picture, { transform: [{ scale: avatarScale }] }]}>
        {onSignInPress ? (
          <View style={[styles.avatar, styles.guest]}>
            <Ionicons name="person-outline" size={21} color={COLORS.white} />
          </View>
        ) : (
          <Avatar
            url={avatarUrl}
            initials={initials}
            color="rgba(255,255,255,0.2)"
            size={AVATAR}
            style={styles.avatar}
            textStyle={styles.initials}
          />
        )}
      </Animated.View>
      <Animated.View style={[styles.copy, { transform: [{ translateX: closeUp }] }]}>
        <Animated.Text
          accessibilityRole="header"
          style={[styles.greeting, { transform: [{ translateY: lift }, { scale }] }]}
          maxFontSizeMultiplier={1.15}
          numberOfLines={1}
        >
          {onSignInPress ? 'Hi there' : firstName ? `Hi, ${firstName}` : 'Hi'}
        </Animated.Text>
        <Animated.View
          accessibilityElementsHidden={collapsed}
          importantForAccessibility={collapsed ? 'no-hide-descendants' : 'auto'}
          style={[styles.locationRow, { opacity }]}
        >
          <Ionicons name="location-outline" size={13} color="rgba(255,255,255,0.8)" />
          <Text style={styles.location} maxFontSizeMultiplier={1.15} numberOfLines={1}>
            Western · London, ON
          </Text>
        </Animated.View>
      </Animated.View>
      {onSignInPress ? (
        <PressableScale style={styles.signIn} onPress={onSignInPress} accessibilityRole="button">
          <Text style={styles.signInText} maxFontSizeMultiplier={1.3}>Sign in</Text>
        </PressableScale>
      ) : (
        <Animated.View style={[styles.actions, { transform: [{ scale: actionScale }] }]}>
          <PressableScale
            style={styles.action}
            onPress={onSavedPress}
            hitSlop={{ top: 9, bottom: 9, left: 5, right: 5 }}
            accessibilityRole="button"
            accessibilityLabel="Saved"
          >
            {({ pressed }) => (
              <Ionicons name={pressed ? 'heart' : 'heart-outline'} size={20} color={COLORS.white} />
            )}
          </PressableScale>
          <PressableScale
            style={styles.action}
            onPress={onBellPress}
            hitSlop={{ top: 9, bottom: 9, left: 5, right: 5 }}
            accessibilityRole="button"
            accessibilityLabel={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
          >
            {({ pressed }) => (
              <>
                <Ionicons
                  name={pressed ? 'notifications' : 'notifications-outline'}
                  size={20}
                  color={COLORS.white}
                />
                {unreadCount > 0 && <View style={styles.dot} />}
              </>
            )}
          </PressableScale>
        </Animated.View>
      )}
    </Animated.View>
  );
}

const AVATAR = 40;

const styles = StyleSheet.create({
  header: {
    height: 68, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20,
  },
  picture: { transformOrigin: 'left center' },
  avatar: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)' },
  guest: {
    width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2,
    backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center',
  },
  initials: { color: COLORS.white, fontWeight: '700', fontSize: SIZES.base },
  copy: { flex: 1, marginLeft: 12 },
  greeting: {
    transformOrigin: 'left center',
    fontFamily: FONTS.bold, fontSize: SIZES.lg, lineHeight: 22, letterSpacing: -0.3, color: COLORS.white,
  },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  location: { flexShrink: 1, fontSize: SIZES.sm, lineHeight: 16, color: 'rgba(255,255,255,0.85)' },
  signIn: { height: 44, paddingLeft: 10, justifyContent: 'center' },
  signInText: { color: COLORS.white, fontWeight: '600', fontSize: SIZES.base },
  actions: { flexDirection: 'row', gap: 10, marginLeft: 10, transformOrigin: 'right center' },
  action: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.17)', alignItems: 'center', justifyContent: 'center',
  },
  dot: {
    position: 'absolute', right: -1, top: -1, width: 12, height: 12, borderRadius: 6,
    borderWidth: 2, borderColor: '#4A2070', backgroundColor: '#E0314B',
  },
});
