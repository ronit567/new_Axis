import { useRef, useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import type { NavigationProp } from '@react-navigation/native'
import { COLORS, SIZES } from '../../constants/theme'
import { useAccountGate } from '../../hooks/useAccountGate'
import { DisplayError } from '../../lib/errors'
import { SavedSearchAlertRepository, type SavedSearchCriteria } from '../../repositories/SavedSearchAlertRepository'
import type { RootStackParamList } from '../../types'
import PrimaryButton from '../PrimaryButton'

type Props = {
  query: string
  filters: SavedSearchCriteria
  navigation: NavigationProp<RootStackParamList>
}

export default function SearchAlertAction({ query, filters, navigation }: Props) {
  const requireAccount = useAccountGate(navigation)
  const saving = useRef(false)
  const [pending, setPending] = useState(false)

  const subscribe = async () => {
    if (saving.current || !requireAccount('search alert')) return
    saving.current = true
    setPending(true)
    try {
      await SavedSearchAlertRepository.subscribe(query, filters)
      Alert.alert('Search saved', 'New matches will appear in Notifications. You can turn off this alert any time.', [
        { text: 'Manage alerts', onPress: () => navigation.navigate('SavedSearchAlerts') },
        { text: 'Done', style: 'cancel' },
      ])
    } catch (error) {
      Alert.alert('Couldn’t save search', error instanceof DisplayError ? error.message : 'Please try again.')
    } finally {
      saving.current = false
      setPending(false)
    }
  }

  return (
    <View style={styles.section}>
      <PrimaryButton title="Notify me about new matches" onPress={subscribe} loading={pending} />
      <Text style={styles.hint}>Matches appear in Notifications and can also send a push to devices with notifications enabled.</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  section: { gap: 8, marginBottom: 24 },
  hint: { color: COLORS.textSecondary, fontSize: SIZES.sm, textAlign: 'center' },
})
