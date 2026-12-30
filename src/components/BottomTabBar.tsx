import { ComponentProps, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView, type BlurViewProps } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS } from '../constants/theme';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { haptics } from '../lib/haptics';
import PressableScale from './PressableScale';

export type TabName = 'Home' | 'Search' | 'Create' | 'Messages' | 'Profile';
type Icon = ComponentProps<typeof Ionicons>['name'];

const TABS: { name: TabName; icon: Icon; activeIcon: Icon }[] = [
  { name: 'Home', icon: 'home-outline', activeIcon: 'home' },
  { name: 'Search', icon: 'search-outline', activeIcon: 'search' },
  { name: 'Create', icon: 'add', activeIcon: 'add' },
  { name: 'Messages', icon: 'chatbubble-outline', activeIcon: 'chatbubble' },
  { name: 'Profile', icon: 'person-outline', activeIcon: 'person' },
];

type Props = {
  blurTarget: BlurViewProps['blurTarget'];
  activeTab: TabName;
  onTabPress: (tab: TabName) => void;
  messagesBadge?: number;
};

export const FLOATING_TAB_BAR_CLEARANCE = 112;
const POST_SLOT = 64;
const INSET = 5;

export default function BottomTabBar({ blurTarget, activeTab, onTabPress, messagesBadge = 0 }: Props) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const slot = Math.max(0, (width - POST_SLOT) / 4);
  const index = TABS.findIndex(tab => tab.name === activeTab);
  const translateX = useRef(new Animated.Value(0)).current;
  const previous = useRef(index);

  useEffect(() => {
    // Post opens a sheet and has a fixed slot even when the pill grows on iPad.
    const target = index > 2 ? (index - 1) * slot + POST_SLOT : index * slot;
    if (previous.current === index || reduced) {
      translateX.setValue(target);
    } else {
      Animated.spring(translateX, {
        toValue: target, friction: 8, tension: 80, useNativeDriver: true,
      }).start();
    }
    previous.current = index;
  }, [index, reduced, slot, translateX]);

  return (
    <View
      style={[styles.container, { paddingBottom: Math.max(insets.bottom - 8, 12) }]}
      pointerEvents="box-none"
    >
      <LinearGradient
        colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.76)']}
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
          <View style={styles.row} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
            <Animated.View
              pointerEvents="none"
              style={[styles.highlight, { width: slot, transform: [{ translateX }] }]}
            />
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
                    scaleTo={0.93}
                    accessibilityRole="button"
                    accessibilityLabel="Create listing"
                  >
                    <Ionicons name="add" size={29} color={COLORS.white} />
                  </PressableScale>
                );
              }
              const selected = activeTab === tab.name;
              const color = selected ? COLORS.primary : '#121214';
              const unread = tab.name === 'Messages' && messagesBadge > 0;
              return (
                <PressableScale
                  key={tab.name}
                  style={styles.tab}
                  onPress={() => {
                    if (!selected) haptics.tap();
                    onTabPress(tab.name);
                  }}
                  accessibilityRole="tab"
                  accessibilityLabel={tab.name}
                  accessibilityValue={unread ? { text: `${messagesBadge} unread` } : undefined}
                  accessibilityState={{ selected }}
                >
                  <View>
                    <Ionicons name={selected ? tab.activeIcon : tab.icon} size={24} color={color} />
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
                    adjustsFontSizeToFit
                    maxFontSizeMultiplier={1.2}
                    style={[styles.label, { color }]}
                  >
                    {tab.name}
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
    alignItems: 'center', paddingHorizontal: 16,
  },
  fade: { ...StyleSheet.absoluteFill, top: -24 },
  shadow: {
    width: '100%', maxWidth: 480, borderRadius: 33,
    shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 15,
    shadowOffset: { width: 0, height: 10 }, elevation: 6,
  },
  pill: {
    height: 66, borderRadius: 33, overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.09)',
  },
  tint: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(255,255,255,0.84)' },
  row: {
    flex: 1, flexDirection: 'row', alignItems: 'center', margin: INSET,
  },
  highlight: {
    position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 28,
    backgroundColor: 'rgba(0,0,0,0.065)',
  },
  tab: {
    flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', gap: 2,
  },
  label: { fontSize: 10.5, lineHeight: 13, fontWeight: '600', maxWidth: '100%' },
  post: {
    width: 52, height: 52, borderRadius: 26, marginHorizontal: (POST_SLOT - 52) / 2,
    alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.primary,
  },
  badge: {
    position: 'absolute', top: -3, left: 19, minWidth: 17, height: 17,
    borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#E0314B',
    alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { color: COLORS.white, fontSize: 11, fontWeight: '700', includeFontPadding: false },
});
