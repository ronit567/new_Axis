import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { nativeApplicationVersion } from 'expo-application';
import { useQuery } from '@tanstack/react-query';
import { fetchReleaseControls } from '../repositories/ReleaseControlsRepository';
import { needsStoreUpdate, type ReleaseControls } from '../lib/releaseControls';
import ErrorState from './ErrorState';
import Screen from './layout/Screen';

const ReleaseControlsContext = createContext<ReleaseControls | null>(null);

export function useReleaseControls() {
  return useContext(ReleaseControlsContext);
}

export default function ReleaseControlsGate({ children }: { children: ReactNode }) {
  const { data: controls, refetch } = useQuery({
    queryKey: ['releaseControls'],
    queryFn: ({ signal }) => fetchReleaseControls(signal),
    retry: false,
    refetchInterval: 60_000,
  });

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refetch();
    });
    return () => subscription.remove();
  }, [refetch]);

  if (needsStoreUpdate(nativeApplicationVersion, controls?.minimum_version)) {
    const store = Platform.OS === 'ios' ? 'the App Store' : 'Google Play';
    return (
      <Screen edges={['top', 'bottom']}>
        <ErrorState
          message={`Update Axis in ${store} to keep using the app. Version ${controls?.minimum_version} or later is required.`}
          onRetry={() => void refetch()}
        />
      </Screen>
    );
  }

  return (
    <ReleaseControlsContext.Provider value={controls ?? null}>
      {children}
    </ReleaseControlsContext.Provider>
  );
}
