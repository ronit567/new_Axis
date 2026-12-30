import { ActivityIndicator } from 'react-native';
import type { NavigationProp } from '@react-navigation/native';
import { COLORS } from '../constants/theme';
import type { RootStackParamList } from '../types';
import ProfilePage from '../components/ProfilePage';
import Screen from '../components/layout/Screen';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import { useMyListings } from '../hooks/useListings';
import { useCurrentProfile } from '../hooks/useProfile';
import { errorMessage } from '../lib/errors';

type Props = { navigation: NavigationProp<RootStackParamList> };

export default function ProfileScreen({ navigation }: Props) {
  const listings = useMyListings();
  const { data: profile, isError, refetch } = useCurrentProfile();

  if (!profile) {
    return (
      <Screen background="surface">
        {isError ? (
          <ErrorState message="Couldn't load your profile. Please try again." onRetry={() => refetch()} />
        ) : <ActivityIndicator style={{ flex: 1 }} color={COLORS.primary} />}
      </Screen>
    );
  }

  return (
    <ProfilePage
      navigation={navigation}
      profile={profile}
      sold={listings.data?.filter(item => item.status === 'sold').length}
      listings={listings.data ?? []}
      loading={listings.isLoading}
      onRefresh={() => Promise.all([refetch(), listings.refetch()])}
      empty={listings.isError && !listings.data ? (
        <ErrorState message={errorMessage(listings.error)} onRetry={() => listings.refetch()} />
      ) : (
        <EmptyState
          icon="storefront-outline"
          title="No listings yet."
          ctaLabel="Post a listing"
          onCta={() => navigation.navigate('CreateListing')}
        />
      )}
    />
  );
}
