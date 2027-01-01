import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Animated, Easing, Keyboard, View, StyleSheet } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { BlurTargetView } from 'expo-blur';
import { StatusBar } from 'expo-status-bar';
import BottomTabBar, { TabName } from '../components/BottomTabBar';
import { COLORS } from '../constants/theme';
import HomeScreen from './HomeScreen';
import SearchScreen, { type SearchEntry } from './SearchScreen';
import MessagesScreen from './MessagesScreen';
import ProfileScreen from './ProfileScreen';
import SignInRequired from '../components/SignInRequired';
import { RootStackParamList } from '../types';
import type { NotificationRow } from '../types/database';
import { navigationRef } from '../lib/navigation';
import { useUnreadConversationCount, useMessagesRealtime } from '../hooks/useMessages';
import { useNotificationsRealtime } from '../hooks/useNotifications';
import { useForegroundCatchUp } from '../hooks/useCatchUp';
import { useNotificationBanner, type BannerContent } from '../context/NotificationBannerContext';
import { useAuth } from '../context/AuthContext';
import { useAccountGate } from '../hooks/useAccountGate';
import { useReducedMotion } from '../hooks/useReducedMotion';

type Props = NativeStackScreenProps<RootStackParamList, 'Main'>;
type Destination = Exclude<TabName, 'Create'>;

// Realtime rows carry only ids (actor/listing), not the joined names the list
// query resolves — so the banner copy is derived from the notification type.
// Unknown/future types still surface a sensible generic banner.
function bannerForNotification(
  row: NotificationRow,
): Pick<BannerContent, 'title' | 'body' | 'icon'> {
  const icon = (name: ComponentProps<typeof Ionicons>['name']) => name;
  switch (row.type) {
    case 'message':
      return { title: 'New message', body: 'You have a new message', icon: icon('chatbubble-ellipses') };
    case 'listing_saved':
      return { title: 'Listing saved', body: 'Someone saved your listing', icon: icon('heart') };
    default:
      return { title: 'New notification', body: 'You have new activity', icon: icon('notifications') };
  }
}

// True when the current route is the Chat for this exact thread — used to
// suppress a redundant message banner for a conversation the user is already
// viewing. Both halves of the thread identity have to match since 0051: a
// message from the same person about a *different* listing lands in a
// different chat, which is not on screen, so it still deserves its banner.
function isViewingChatWith(partnerId: string | null, listingId: string | null): boolean {
  if (!partnerId || !navigationRef.isReady()) return false;
  const route = navigationRef.getCurrentRoute();
  if (route?.name !== 'Chat') return false;
  const params = route.params as RootStackParamList['Chat'] | undefined;
  return params?.partnerId === partnerId && (params?.listingId ?? null) === listingId;
}

export default function MainScreen(props: Props) {
  const { isGuest, user } = useAuth();
  return <MainSession key={user?.id ?? (isGuest ? 'guest' : 'signed-out')} {...props} />;
}

function MainSession({ navigation }: Props) {
  const contentRef = useRef<View>(null);
  const [activeTab, setActiveTab] = useState<Destination>('Home');
  const tab = useRef<Destination>('Home');
  const entrance = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotion();
  const [hasVisitedSearch, setHasVisitedSearch] = useState(false);
  const [searchRequest, setSearchRequest] = useState<{ entry: SearchEntry }>();
  const banner = useNotificationBanner();
  // Home and Search are public. The inbox and profile need an account.
  const { isGuest } = useAuth();
  const requireAccount = useAccountGate(navigation);
  const signIn = () => navigation.navigate('SignIn');
  const createAccount = () => navigation.navigate('CreateAccount');
  // Lives here (not in a chat screen) so incoming messages land in the cache
  // for the whole signed-in session, keeping the inbox fresh in the background.
  useMessagesRealtime();
  // Realtime has no replay, so a gap (backgrounded, network handoff) has to be
  // made up with a fetch once the app is back.
  useForegroundCatchUp();
  // Same placement rationale: keeps the Home bell dot and the notifications
  // list live for the whole signed-in session. The callback surfaces each new
  // notification as a foreground banner (tap → open the Notifications list).
  useNotificationsRealtime((row) => {
    // Skip the redundant "New message" banner when the user is already looking
    // at that sender's chat — the incoming bubble (via useMessagesRealtime)
    // already shows the message there.
    if (row.type === 'message' && isViewingChatWith(row.actor_id, row.listing_id)) return;
    banner.show({
      ...bannerForNotification(row),
      onPress: () => navigation.navigate('Notifications'),
    });
  });
  // Same cache MessagesScreen reads; the realtime hook above invalidates it on
  // every INSERT/UPDATE, so the tab badge tracks conversations with unread
  // across the session.
  const unreadTotal = useUnreadConversationCount();

  const renderGuestTab = (tab: 'Messages' | 'Profile') => {
    switch (tab) {
      case 'Messages':
        return (
          <SignInRequired
            title="Messages"
            icon="chatbubble-ellipses-outline"
            heading="Talk to sellers"
            body="Sign in to ask questions, make offers and arrange a pickup with verified Western students."
            onSignIn={signIn}
            onCreateAccount={createAccount}
          />
        );
      case 'Profile':
        return (
          <SignInRequired
            title="Profile"
            icon="person-outline"
            heading="You're browsing as a guest"
            body="Create an account with your @uwo.ca email to sell, save listings and message sellers."
            onSignIn={signIn}
            onCreateAccount={createAccount}
            legal={{
              onPrivacyPolicy: () => navigation.navigate('PrivacyPolicy'),
              onTermsOfService: () => navigation.navigate('TermsOfService'),
              onCommunityGuidelines: () => navigation.navigate('CommunityGuidelines'),
            }}
          />
        );
    }
  };

  useEffect(() => {
    if (reduced) {
      entrance.setValue(1);
      return;
    }
    const animation = Animated.timing(entrance, {
      toValue: 1, duration: 190, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [activeTab, entrance, reduced]);

  const switchTab = (destination: Destination) => {
    if (tab.current === destination) return;
    if (tab.current === 'Search') Keyboard.dismiss();
    if (destination === 'Search') setHasVisitedSearch(true);
    tab.current = destination;
    entrance.setValue(reduced ? 1 : 0);
    setActiveTab(destination);
  };

  const openSearch = (entry: SearchEntry) => {
    setSearchRequest({ entry });
    switchTab('Search');
  };

  const renderAccountTab = (tab: 'Messages' | 'Profile') => {
    if (isGuest) return renderGuestTab(tab);
    return tab === 'Messages'
      ? <MessagesScreen navigation={navigation} onBrowseListings={() => switchTab('Home')} />
      : <ProfileScreen navigation={navigation} />;
  };

  const handleTabPress = (tab: TabName) => {
    if (tab === 'Create') {
      if (requireAccount('sell')) navigation.navigate('CreateListing');
      return;
    }
    switchTab(tab);
  };

  // BottomTabBar renders its own absolutely-positioned overlay, so it floats
  // above `content` instead of taking flow space beneath it.
  return (
    <View style={styles.container}>
      <BlurTargetView ref={contentRef} style={styles.content}>
        <Animated.View style={[styles.content, {
          opacity: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }),
          transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [5, 0] }) }],
        }]}>
          <BrowseTab visible={activeTab === 'Home'}>
            <HomeScreen navigation={navigation} onSearch={openSearch} visible={activeTab === 'Home'} />
          </BrowseTab>
          {hasVisitedSearch && (
            <BrowseTab visible={activeTab === 'Search'}>
              <SearchScreen navigation={navigation} request={searchRequest} visible={activeTab === 'Search'} />
            </BrowseTab>
          )}
          {(activeTab === 'Messages' || activeTab === 'Profile') && renderAccountTab(activeTab)}
        </Animated.View>
      </BlurTargetView>
      <StatusBar style="dark" />
      <BottomTabBar
        blurTarget={contentRef}
        activeTab={activeTab}
        onTabPress={handleTabPress}
        messagesBadge={unreadTotal}
      />
    </View>
  );
}

function BrowseTab({ visible, children }: { visible: boolean; children: React.ReactNode }) {
  return (
    <View
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      pointerEvents={visible ? 'auto' : 'none'}
      style={[styles.browseScene, !visible && styles.hiddenScene]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  browseScene: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  // Keep native list bounds intact so returning to a tab preserves the offset.
  hiddenScene: { transform: [{ translateX: -30000 }] },
  container: {
    flex: 1,
    backgroundColor: COLORS.white,
  },
  content: {
    flex: 1,
  },
});
