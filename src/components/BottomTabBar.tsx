import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Animated, View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView, type BlurViewProps } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, SIZES } from '../constants/theme';
import { haptics } from '../lib/haptics';
import { useReducedMotion } from '../hooks/useReducedMotion';
import PressableScale from './PressableScale';

export type TabName = 'Home' | 'Search' | 'Create' | 'Messages' | 'Profile';
type Icon = ComponentProps<typeof Ionicons>['name'];

const TABS: { name: TabName; icon: Icon; activeIcon: Icon }[] = [
  { name: 'Home', icon: 'home-outline', activeIcon: 'home' },
  { name: 'Search', icon: 'search-outline', activeIcon: 'search' },
  { name: 'Create', icon: 'add', activeIcon: 'add' },
  { name: 'Messages', icon: 'chatbubble-ellipses-outline', activeIcon: 'chatbubble-ellipses' },
  { name: 'Profile', icon: 'person-outline', activeIcon: 'person' },
];

type Props = {
  blurTarget: BlurViewProps['blurTarget'];
  activeTab: TabName;
  onTabPress: (tab: TabName) => void;
  messagesBadge?: number;
};

export const FLOATING_TAB_BAR_CLEARANCE = 128;
const POST_SLOT = 58;
const ROW_INSET = 6;
const SELECTION_INSET = 4;

export default function BottomTabBar({ blurTarget, activeTab, onTabPress, messagesBadge = 0 }: Props) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const index = TABS.findIndex(tab => tab.name === activeTab);
  const slot = Math.max(0, (width - ROW_INSET * 2 - POST_SLOT) / 4);
  const highlightX = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!width) return;
    const target = index > 2 ? (index - 1) * slot + POST_SLOT : index * slot;
    if (reduced) {
      highlightX.setValue(target);
      return;
    }
    const animation = Animated.spring(highlightX, {
      toValue: target, stiffness: 360, damping: 34, mass: 0.8, useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [highlightX, index, reduced, slot, width]);

  return (
    <View
      style={[styles.container, { paddingBottom: Math.max(insets.bottom - 8, 12) }]}
      pointerEvents="box-none"
    >
      <LinearGradient
        colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.84)', COLORS.white]}
        locations={[0, 0.35, 0.67]}
        style={styles.fade}
        pointerEvents="none"
      />
      <View style={styles.shadow}>
        <BlurView
          intensity={70}
          tint="light"
          style={styles.pill}
          blurMethod="dimezisBlurViewSdk31Plus"
          blurTarget={blurTarget}
        >
          <View pointerEvents="none" style={styles.tint} />
          <View style={styles.row} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
            {slot > SELECTION_INSET * 2 && (
              <Animated.View
                pointerEvents="none"
                style={[styles.selection, { width: slot - SELECTION_INSET * 2, transform: [{ translateX: highlightX }] }]}
              />
            )}
            {TABS.map(tab => {
              if (tab.name === 'Create') {
                return (
                  <PressableScale
                    key={tab.name}
                    style={styles.post}
                    onPress={() => {
                      haptics.tap();
                      onTabPress('Create');
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Create listing"
                  >
                    <Ionicons name="add" size={26} color={COLORS.white} />
                  </PressableScale>
                );
              }
              const selected = activeTab === tab.name;
              const color = selected ? COLORS.primary : COLORS.textMuted;
              const unread = tab.name === 'Messages' && messagesBadge > 0;
              const label = tab.name === 'Messages' ? 'Inbox' : tab.name;
              return (
                <PressableScale
                  key={tab.name}
                  style={styles.tab}
                  onPress={() => {
                    if (!selected) haptics.tap();
                    onTabPress(tab.name);
                  }}
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  accessibilityValue={unread ? { text: `${messagesBadge} unread` } : undefined}
                  accessibilityState={{ selected }}
                >
                  <View>
                    <Ionicons name={selected ? tab.activeIcon : tab.icon} size={22} color={color} />
                    {unread && (
                      <View style={styles.badge}>
                        <Text style={styles.badgeText} maxFontSizeMultiplier={1}>
                          {messagesBadge > 9 ? '9+' : messagesBadge}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.2}
                    style={[styles.label, { color }]}
                  >
                    {label}
                  </Text>
                </PressableScale>
              );
            })}
          </View>
        </BlurView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    alignItems: 'center', paddingHorizontal: 21,
  },
  fade: { ...StyleSheet.absoluteFill, top: -42 },
  shadow: {
    width: '100%', maxWidth: 480, borderRadius: 28,
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 13,
    shadowOffset: { width: 0, height: 7 }, elevation: 6,
  },
  pill: {
    height: 56, borderRadius: 28, overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.06)',
  },
  tint: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(255,255,255,0.84)' },
  row: {
    flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: ROW_INSET,
  },
  selection: {
    position: 'absolute', left: ROW_INSET + SELECTION_INSET, top: 5, bottom: 5,
    borderRadius: 22, backgroundColor: COLORS.primaryTint,
  },
  tab: {
    flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', gap: 2,
  },
  label: { fontSize: 10, lineHeight: 12, fontWeight: '600', maxWidth: '100%' },
  post: {
    width: 44, height: 44, borderRadius: 22, marginHorizontal: (POST_SLOT - 44) / 2,
    alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.primary,
  },
  badge: {
    position: 'absolute', top: -3, left: 19, minWidth: 17, height: 17,
    borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#E0314B',
    alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { color: COLORS.white, fontSize: SIZES.xs, fontWeight: '700', includeFontPadding: false },
});
