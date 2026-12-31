import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, AppState, Linking, Platform } from 'react-native';
import { nativeApplicationVersion } from 'expo-application';
import { fetchReleaseControls } from '../repositories/ReleaseControlsRepository';
import { needsStoreUpdate, type ReleaseControls } from '../lib/releaseControls';
import ActivitySpinner from './ActivitySpinner';
import ErrorState from './ErrorState';
import Screen from './layout/Screen';

const ReleaseControlsContext = createContext<ReleaseControls | null>(null);
const AXIS_APP_STORE_URL = 'https://apps.apple.com/ca/app/axis-student-marketplace/id6814599468';

export function useReleaseControls() {
  return useContext(ReleaseControlsContext);
}

export default function ReleaseControlsGate({ children }: { children: ReactNode }) {
  const [controls, setControls] = useState<ReleaseControls | null>();
  const activeRequest = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (activeRequest.current) return;
    const request = new AbortController();
    activeRequest.current = request;
    try {
      const latest = await fetchReleaseControls(request.signal);
      if (!request.signal.aborted) setControls(previous => latest ?? previous ?? null);
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, 60_000);
    return () => {
      subscription.remove();
      clearInterval(interval);
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [refresh]);

  if (controls === undefined) return <ActivitySpinner size="large" style={{ flex: 1 }} />;

  if (controls && needsStoreUpdate(nativeApplicationVersion, controls.minimum_version)) {
    const isIOS = Platform.OS === 'ios';
    const store = isIOS ? 'the App Store' : 'Google Play';
    return (
      <Screen edges={['top', 'bottom']}>
        <ErrorState
          message={`Update Axis in ${store} to keep using the app. Version ${controls.minimum_version} or later is required.`}
          onRetry={() => void refresh()}
          action={isIOS ? {
            title: 'Open App Store',
            onPress: () => void Linking.openURL(AXIS_APP_STORE_URL).catch(() =>
              Alert.alert("Couldn't open the App Store", 'Search for Axis - Student Marketplace in the App Store.')),
          } : undefined}
        />
      </Screen>
    );
  }

  return (
    <ReleaseControlsContext.Provider value={controls}>
      {children}
    </ReleaseControlsContext.Provider>
  );
}
