import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import EmptyState from '../components/EmptyState'
import ErrorState from '../components/ErrorState'
import PressableScale from '../components/PressableScale'
import SkeletonLoader from '../components/SkeletonLoader'
import Screen from '../components/layout/Screen'
import ScreenHeader from '../components/layout/ScreenHeader'
import { priceLabel } from '../components/search/SearchFilterSheet'
import { COLORS, FONTS, SIZES } from '../constants/theme'
import { useAuth } from '../context/AuthContext'
import { queryKeys } from '../hooks/queryKeys'
import { DisplayError } from '../lib/errors'
import { SavedSearchAlertRepository } from '../repositories/SavedSearchAlertRepository'
import type { RootStackParamList } from '../types'

type Props = NativeStackScreenProps<RootStackParamList, 'SavedSearchAlerts'>

export default function SavedSearchAlertsScreen({ navigation }: Props) {
  const { user } = useAuth()
  return (
    <Screen background="surface">
      <ScreenHeader title="Saved search alerts" onBack={() => navigation.goBack()} bordered />
      {user && <SavedSearchList key={user.id} userId={user.id} onBack={() => navigation.goBack()} />}
    </Screen>
  )
}

function SavedSearchList({ userId, onBack }: { userId: string; onBack: () => void }) {
  const client = useQueryClient()
  const queryKey = queryKeys.savedSearchAlerts(userId)
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey,
    queryFn: () => SavedSearchAlertRepository.list(userId),
    refetchOnMount: 'always',
  })
  const removal = useMutation({
    mutationKey: ['turnOffSavedSearchAlert'],
    mutationFn: (id: string) => SavedSearchAlertRepository.remove(userId, id),
    onSuccess: (_result, id) => {
      client.setQueryData<typeof data>(queryKey, current => current?.filter(row => row.id !== id))
      return client.invalidateQueries({ queryKey })
    },
    onError: () => Alert.alert('Couldn’t turn off alert', 'Please try again.'),
  })

  if (isPending) return <View style={styles.loading}><SkeletonLoader width="100%" height={64} /></View>
  if (isError && !data) {
    return <ErrorState
      message={error instanceof DisplayError ? error.message : 'Couldn’t load your saved search alerts.'}
      onRetry={() => void refetch()}
    />
  }
  if (!data?.length) {
    return <EmptyState icon="notifications-outline" title="No saved search alerts"
      ctaLabel="Go back" onCta={onBack} />
  }
  return (
    <ScrollView contentContainerStyle={styles.list}>
      {data.map(row => {
        const criteria = [
          ...row.categories,
          row.condition,
          row.price_min != null || row.price_max != null
            ? priceLabel({ min: row.price_min ?? undefined, max: row.price_max ?? undefined })
            : null,
        ].filter(Boolean).join(' · ')
        const label = row.query || criteria
        return (
          <View key={row.id} style={styles.row}>
            <View style={styles.description}>
              <Text style={styles.query}>{label}</Text>
              {row.query && criteria ? <Text style={styles.criteria}>{criteria}</Text> : null}
            </View>
            <PressableScale
              onPress={() => removal.mutate(row.id)}
              disabled={removal.isPending}
              accessibilityRole="button"
              accessibilityLabel={`Turn off alert for ${label}`}
              accessibilityState={{ disabled: removal.isPending, busy: removal.isPending && removal.variables === row.id }}
              style={styles.action}
            >
              <Text style={styles.actionLabel}>{removal.isPending && removal.variables === row.id ? 'Turning off…' : 'Turn off'}</Text>
            </PressableScale>
          </View>
        )
      })}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 20, paddingBottom: 24 },
  loading: { padding: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.inputBorder },
  description: { flex: 1, gap: 4 },
  query: { fontSize: SIZES.base, fontFamily: FONTS.semibold, color: COLORS.text },
  criteria: { fontSize: SIZES.sm, color: COLORS.textSecondary },
  action: { minHeight: 44, paddingHorizontal: 4, justifyContent: 'center' },
  actionLabel: { fontSize: SIZES.sm, fontFamily: FONTS.semibold, color: COLORS.primary },
})
