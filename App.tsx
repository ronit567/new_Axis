import 'react-native-url-polyfill/auto';
import { Alert } from 'react-native';
import { useEffect, useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import {
  useFonts,
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_600SemiBold,
  DMSans_700Bold,
  DMSans_800ExtraBold,
} from '@expo-google-fonts/dm-sans';
import { RootStackParamList } from './src/types';
import { navigationRef } from './src/lib/navigation';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { NotificationBannerProvider } from './src/context/NotificationBannerContext';
import { useCurrentProfile } from './src/hooks/useProfile';
import { useReducedMotion } from './src/hooks/useReducedMotion';
import { ListingNavigationProvider, useListingNavigation } from './src/hooks/useListingNavigation';
import { DURATION } from './src/constants/motion';
import QueryProvider from './src/providers/QueryProvider';
import ActivitySpinner from './src/components/ActivitySpinner';
import Screen from './src/components/layout/Screen';
import PrimaryButton from './src/components/PrimaryButton';
import ErrorState from './src/components/ErrorState';
import ErrorBoundary from './src/components/ErrorBoundary';
import ReleaseControlsGate from './src/components/ReleaseControlsGate';
import { initCrashReporting } from './src/lib/sentry';
import { configureForegroundPresentation } from './src/lib/push/native';
import { usePushRegistration, usePushTapRouting } from './src/hooks/usePushNotifications';

SplashScreen.preventAutoHideAsync().catch(() => {});

// Before anything renders, so a throw during the first mount is still reported.
initCrashReporting();

// A push that arrives while Axis is open stays silent at the OS level: the
// in-app realtime banner (NotificationBannerContext) already covers it.
configureForegroundPresentation();

// If the bundled fonts fail to load — or never report back — the app starts on
// the system font instead of sitting on the splash screen forever.
const FONT_LOAD_TIMEOUT_MS = 4000;

// ── Signed-out: auth & onboarding ──
import WelcomeScreen from './src/screens/WelcomeScreen';
import SignInScreen from './src/screens/SignInScreen';
import CreateAccountScreen from './src/screens/CreateAccountScreen';
import VerifyEmailScreen from './src/screens/VerifyEmailScreen';
import ForgotPasswordScreen from './src/screens/ForgotPasswordScreen';
import ResetPasswordScreen from './src/screens/ResetPasswordScreen';
import SetupProfileScreen from './src/screens/SetupProfileScreen';

// ── Signed-in: the app ──
import MainScreen from './src/screens/MainScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import EditProfileScreen from './src/screens/EditProfileScreen';
import ManageListingsScreen from './src/screens/ManageListingsScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import SavedSearchAlertsScreen from './src/screens/SavedSearchAlertsScreen';
import SavedScreen from './src/screens/SavedScreen';
import ListingDetailScreen from './src/screens/ListingDetailScreen';
import SellerProfileScreen from './src/screens/SellerProfileScreen';
import CreateListingScreen from './src/screens/CreateListingScreen';
import EditListingScreen from './src/screens/EditListingScreen';
import MessagesScreen from './src/screens/MessagesScreen';
import ChatScreen from './src/screens/ChatScreen';
import NotificationsScreen from './src/screens/NotificationsScreen';
import BlockedUsersScreen from './src/screens/BlockedUsersScreen';
import PrivacyPolicyScreen from './src/screens/PrivacyPolicyScreen';
import TermsOfServiceScreen from './src/screens/TermsOfServiceScreen';
import CommunityGuidelinesScreen from './src/screens/CommunityGuidelinesScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

/**
 * One navigator, four mutually exclusive groups, gated on session AND
 * profile existence (not session alone — see AX-301): a signed-in user with
 * no `profiles` row yet is routed to a mandatory SetupProfile step instead of
 * the main app, and a signed-out user who chose "Browse without an account"
 * gets the guest group instead of Welcome. React Navigation animates each swap
 * and resets the outgoing group's state automatically, so there's no manual
 * navigate/reset.
 */
function RootNavigator() {
  const { isSignedIn, isGuest, browseAsGuest, loading, signup, signupReturn, restoreFailed, retryRestore, continueSignedOut } = useAuth();
  const reducedMotion = useReducedMotion();
  const {
    data: profile,
    isLoading: profileLoading,
    isError: profileError,
    refetch: refetchProfile,
  } = useCurrentProfile();

  const browseState = loading || restoreFailed || signup || signupReturn || (isSignedIn && !profile)
    ? 'loading'
    : isSignedIn ? 'account' : isGuest ? 'guest' : 'welcome';
  useListingNavigation(browseState, browseAsGuest);

  useEffect(() => {
    if (signupReturn && !signup && !isSignedIn) navigationRef.navigate(signupReturn.screen);
  }, [signupReturn, signup, isSignedIn]);

  // Gate here rather than in AuthProvider so the provider tree (and
  // NavigationContainer) stays mounted while the session/profile are loading.
  if (loading || (isSignedIn && profileLoading)) {
    return <ActivitySpinner size="large" style={{ flex: 1 }} />;
  }

  if (restoreFailed) {
    return (
      <Screen edges={['top', 'bottom']} style={{ padding: 20 }}>
        <ErrorState message="Couldn't restore your account." onRetry={retryRestore} />
        <PrimaryButton
          title="Continue signed out"
          onPress={() => void continueSignedOut().catch(() =>
            Alert.alert("Couldn't clear this device", 'Please try again.'))}
        />
      </Screen>
    );
  }

  // A failed fetch leaves `profile` as `undefined`, not `null` — treat that
  // as "unknown" and show a retry, not as "no profile row" (which would
  // wrongly force an existing user back through onboarding on e.g. a network
  // blip). Only a successful fetch that actually found nothing (`null`)
  // means onboarding is needed.
  if (isSignedIn && profileError && profile === undefined) {
    return (
      <ErrorState
        message="Couldn't load your profile. Check your connection and try again."
        onRetry={() => refetchProfile()}
      />
    );
  }

  const needsOnboarding = isSignedIn && profile === null;

  // Full-screen slides are the largest motion in the app, so Reduce Motion
  // swaps every push for a cross-fade. Screens that already choreograph their
  // own entrance keep their explicit option below — `none` is nothing to
  // reduce, and the two bottom-sheet routes fade rather than travel.
  const pushAnimation = reducedMotion ? 'fade' : 'slide_from_right';
  const sheetAnimation = reducedMotion ? 'fade' : 'slide_from_bottom';
  // Let the photo lead the entrance and leave horizontal gallery swipes to
  // the pager. The native edge-back gesture remains available.
  const listingAnimation = {
    animation: 'fade',
    animationDuration: DURATION.base,
    fullScreenGestureEnabled: false,
  } as const;

  // The white form rises into view from Welcome. Preserve the edge
  // gesture for returning to the previous form or welcome screen.
  const authAnimation = {
    animation: reducedMotion ? 'fade' : 'fade_from_bottom',
    animationDuration: reducedMotion ? DURATION.fast : DURATION.base,
    fullScreenGestureEnabled: false,
  } as const;

  // Sign-in and sign-up, for Welcome and for a guest who decides to join.
  // Finishing either starts a session, which swaps the group on its own.
  const authScreens = (
    <>
      <Stack.Screen name="SignIn" component={SignInScreen} options={authAnimation} />
      <Stack.Screen name="CreateAccount" component={CreateAccountScreen} options={authAnimation} />
      <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={authAnimation} />
      <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} options={authAnimation} />
    </>
  );

  // Registered in every group except onboarding. CreateAccount asks users to
  // agree to these before an account exists, so they have to be reachable
  // signed out too — consenting to a document you cannot open isn't consent,
  // and App Review checks for it. Duplicate names across groups are fine: only
  // one group is ever mounted.
  const legalScreens = (
    <>
      <Stack.Screen name="PrivacyPolicy" component={PrivacyPolicyScreen} />
      <Stack.Screen name="TermsOfService" component={TermsOfServiceScreen} />
      <Stack.Screen
        name="CommunityGuidelines"
        component={CommunityGuidelinesScreen}
      />
    </>
  );

  return (
    <Stack.Navigator
      screenOptions={{ headerShown: false, animation: pushAnimation }}
    >
      {signup ? (
        <Stack.Screen
          name="VerifyEmail"
          component={VerifyEmailScreen}
          initialParams={{ email: signup.email }}
        />
      ) : isGuest ? (
        // Guest browsing (App Review Guideline 5.1.1(v)): the feed, search and
        // listing detail, which 0053 lets anon read. Everything account-based
        // either isn't registered here or asks the guest to sign in first
        // (useAccountGate). The navigationKey matters because Main, Saved and
        // ListingDetail are also signed-in routes: without it React Navigation
        // would keep those routes, mounted, across the sign-in swap.
        <Stack.Group navigationKey="guest">
          <Stack.Screen name="Main" component={MainScreen} />
          <Stack.Screen name="Saved" component={SavedScreen} />
          <Stack.Screen name="ListingDetail" component={ListingDetailScreen} options={listingAnimation} />
          {authScreens}
          {legalScreens}
        </Stack.Group>
      ) : !isSignedIn ? (
        <Stack.Group>
          <Stack.Screen name="Welcome" component={WelcomeScreen} />
          {authScreens}
          {legalScreens}
        </Stack.Group>
      ) : needsOnboarding ? (
        <Stack.Group>
          <Stack.Screen name="SetupProfile" component={SetupProfileScreen} />
        </Stack.Group>
      ) : (
        <Stack.Group>
          <Stack.Screen name="Main" component={MainScreen} />
          <Stack.Screen name="Profile" component={ProfileScreen} />
          <Stack.Screen name="EditProfile" component={EditProfileScreen} />
          <Stack.Screen name="ManageListings" component={ManageListingsScreen} />
          <Stack.Screen name="Settings" component={SettingsScreen} />
          <Stack.Screen name="SavedSearchAlerts" component={SavedSearchAlertsScreen} />
          <Stack.Screen name="Saved" component={SavedScreen} />
          <Stack.Screen name="ListingDetail" component={ListingDetailScreen} options={listingAnimation} />
          <Stack.Screen name="SellerProfile" component={SellerProfileScreen} />
          {/* 250ms (vs the platform default) keeps the compose slide snappy —
              CreateListing's is timed to play right after the circle-expand
              reveal MainScreen runs from the + button. */}
          <Stack.Screen
            name="CreateListing"
            component={CreateListingScreen}
            options={{ animation: sheetAnimation, animationDuration: 250 }}
          />
          <Stack.Screen
            name="EditListing"
            component={EditListingScreen}
            options={{ animation: sheetAnimation, animationDuration: 250 }}
          />
          <Stack.Screen name="Messages" component={MessagesScreen} />
          {/* Right swipes on chat rows belong to Reply. Keep the native edge gesture. */}
          <Stack.Screen name="Chat" component={ChatScreen} options={{ fullScreenGestureEnabled: false }} />
          <Stack.Screen name="Notifications" component={NotificationsScreen} />
          <Stack.Screen name="BlockedUsers" component={BlockedUsersScreen} />
          {/* Also registered in the signed-out group: Settings' "Change
              password" reuses the same email-code reset flow while a session
              exists (ResetPassword handles both cases — see its success
              branch). */}
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
          <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} />
          {legalScreens}
        </Stack.Group>
      )}
    </Stack.Navigator>
  );
}

/**
 * Push notifications' two root responsibilities, mounted once inside every
 * provider they need: keeping this device's registration in step with the
 * session (never prompting), and routing a tapped notification once auth, the
 * profile and the signed-in navigator are all ready. Renders nothing.
 */
function PushNotificationsBridge() {
  usePushRegistration();
  usePushTapRouting();
  return null;
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_600SemiBold,
    DMSans_700Bold,
    DMSans_800ExtraBold,
  });
  const [fontWaitOver, setFontWaitOver] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setFontWaitOver(true), FONT_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  const ready = fontsLoaded || !!fontError || fontWaitOver;

  useEffect(() => {
    if (ready) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [ready]);

  if (!ready) {
    return null;
  }

  return (
    // Outermost, above the providers: a throw inside AuthProvider or
    // QueryProvider is exactly the kind that white-screens the app, and a
    // boundary nested under them would go down with the tree it was meant to
    // catch. SafeAreaProvider is the one thing the fallback needs, so the
    // boundary's own SafeAreaView uses the platform inset directly.
    <ErrorBoundary>
      <ListingNavigationProvider>
        <SafeAreaProvider>
          <ReleaseControlsGate>
            <AuthProvider>
              <QueryProvider>
                <NotificationBannerProvider>
                  <PushNotificationsBridge />
                  <NavigationContainer ref={navigationRef}>
                    <RootNavigator />
                  </NavigationContainer>
                </NotificationBannerProvider>
              </QueryProvider>
            </AuthProvider>
          </ReleaseControlsGate>
        </SafeAreaProvider>
      </ListingNavigationProvider>
    </ErrorBoundary>
  );
}
