import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ProfileRepository,
  UpsertProfileInput,
} from '../repositories/ProfileRepository'
import { LocalPhoto, StorageRepository } from '../repositories/StorageRepository'
import { signOut, useAuth } from '../context/AuthContext'
import { DisplayError } from '../lib/errors'
import { queryKeys } from './queryKeys'

// Keep the previous object until the profile write is confirmed.
export type UpsertProfileVars = UpsertProfileInput & {
  photo?: LocalPhoto | null
  removePhoto?: boolean
  previousAvatar?: string | null
}

export function useProfile(userId: string) {
  const { user } = useAuth()
  return useQuery({
    queryKey: queryKeys.profile(user?.id ?? '', userId),
    queryFn: () => ProfileRepository.getById(userId),
    enabled: !!user && !!userId,
  })
}

export function useCurrentProfile() {
  const { user } = useAuth()
  return useQuery({
    queryKey: queryKeys.currentProfile(user?.id ?? ''),
    queryFn: () => ProfileRepository.getCurrent(),
    enabled: !!user,
  })
}

export function useUpsertProfile() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['upsertProfile'],
    mutationFn: async ({ photo, removePhoto, previousAvatar, ...input }: UpsertProfileVars) => {
      if (!user) throw new Error('Not signed in')
      if (photo) {
        input.avatar_url = await StorageRepository.uploadAvatar(user.id, photo)
      } else if (removePhoto) {
        input.avatar_url = null
      }
      const profile = await ProfileRepository.upsert(user.id, input)
      if ((photo || removePhoto) && previousAvatar && previousAvatar !== input.avatar_url) {
        try {
          await StorageRepository.removeAvatar(user.id, previousAvatar)
        } catch {
          if (!photo) throw new DisplayError('Your profile was saved. Tap Save again to finish removing the photo.')
        }
      }
      return profile
    },
    onSuccess: profile => {
      // Set the cache directly (not just invalidate) so RootNavigator's
      // profile-existence gate flips to the main app immediately instead of
      // waiting on a background refetch.
      queryClient.setQueryData(queryKeys.currentProfile(user?.id ?? ''), profile)
      queryClient.invalidateQueries({ queryKey: ['profile'] })
    },
  })
}

export function useDeleteAccount() {
  const { user } = useAuth()
  return useMutation({
    mutationKey: ['deleteAccount'],
    mutationFn: async () => {
      if (user) await StorageRepository.deleteAllPhotos(user.id)
      await ProfileRepository.deleteAccount()
    },
    // The account (and its session) no longer exists server-side once this
    // resolves — reuse the same offline-safe signOut as the explicit sign-out
    // button to clear the local session/tokens and the query cache.
    onSuccess: () => signOut(),
  })
}
