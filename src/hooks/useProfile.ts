import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ProfileRepository,
  UpsertProfileInput,
} from '../repositories/ProfileRepository'
import { LocalPhoto, StorageRepository } from '../repositories/StorageRepository'
import { signOut, useAuth } from '../context/AuthContext'
import { openDraft } from '../repositories/ListingDraft'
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
      // The profile write has committed even if removing the previous file fails.
      let removalPending = false
      let retryReplacement: (() => Promise<void>) | undefined
      if ((photo || removePhoto) && previousAvatar && previousAvatar !== input.avatar_url) {
        try {
          await StorageRepository.removeAvatar(user.id, previousAvatar)
        } catch {
          if (photo) retryReplacement = () => StorageRepository.removeAvatar(user.id, previousAvatar)
          else removalPending = true
        }
      }
      return { profile, removalPending, retryReplacement }
    },
    onSuccess: ({ profile }) => {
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
      if (!user) throw new Error('Not signed in')
      await ProfileRepository.deleteAccount(user.id)
      // Local drafts are outside the database cascade. A filesystem error
      // must not strand a deleted account on the device.
      await openDraft(user.id).then(draft => draft.clear()).catch(() => undefined)
      await signOut(user.id)
    },
  })
}
