import { useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import ProfilePage from '../components/ProfilePage';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import ReportModal from '../components/ReportModal';
import { useAuth } from '../context/AuthContext';
import { useSellerListings } from '../hooks/useListings';
import { useToggleSaved } from '../hooks/useSavedListings';
import { useCreateReport } from '../hooks/useReports';
import { useBlockUser } from '../hooks/useBlocks';
import { errorMessage } from '../lib/errors';
import { haptics } from '../lib/haptics';
import type { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'SellerProfile'>;

export default function SellerProfileScreen({ navigation, route }: Props) {
  const { seller, chat, fromChat } = route.params;
  const { user } = useAuth();
  const own = user?.id === seller.id;
  const [reportVisible, setReportVisible] = useState(false);
  const listings = useSellerListings(seller.id);
  const { mutate: toggleSaved } = useToggleSaved();
  const createReport = useCreateReport();
  const blockUser = useBlockUser();

  const message = () => {
    haptics.tap();
    if (fromChat) return navigation.goBack();
    navigation.navigate('Chat', chat ?? {
      listingId: null,
      partnerId: seller.id,
      partner: {
        id: seller.id, name: seller.name, initials: seller.initials,
        avatarColor: seller.avatarColor, avatarUrl: seller.avatarUrl,
      },
    });
  };

  return (
    <>
      <ProfilePage
        navigation={navigation}
        profile={seller}
        sold={seller.stats.sold}
        listings={listings.data ?? []}
        loading={listings.isLoading}
        onRefresh={() => listings.refetch()}
        sellerActions={own ? {} : {
          message,
          save: toggleSaved,
          report: () => {
            haptics.tap();
            setReportVisible(true);
          },
        }}
        empty={listings.isError && !listings.data ? (
          <ErrorState message={errorMessage(listings.error)} onRetry={() => listings.refetch()} />
        ) : (
          <EmptyState
            icon="storefront-outline"
            title={`${seller.name} has no active listings.`}
            ctaLabel="Go back"
            onCta={() => navigation.goBack()}
          />
        )}
      />
      <ReportModal
        visible={reportVisible}
        target="user"
        targetName={seller.name}
        onClose={() => setReportVisible(false)}
        onSubmit={(reason, note) =>
          createReport.mutateAsync({ targetType: 'user', targetUserId: seller.id, reason, note })
        }
        onBlock={() => blockUser.mutateAsync(seller.id)}
        onBlocked={() => navigation.goBack()}
      />
    </>
  );
}
