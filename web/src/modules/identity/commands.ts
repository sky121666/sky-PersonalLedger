import type { AxiosRequestConfig } from 'axios'
import { useQueryClient } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { profileApi } from './profileApi'
import { apiTokenApi, type CreateTokenRequest } from './tokenApi'
import { identityQueries } from './queries'

export function useIdentityCommands() {
  const client = useQueryClient()
  const identity = useQueryIdentity()
  async function change<Result>(operation: (config: AxiosRequestConfig) => Promise<Result>, resource?: string) {
    const owner = identity.value
    if (owner.userId === null) throw Error('当前用户尚未确认')
    const result = await operation(sessionRequestOptions(owner))
    if (resource) await client.invalidateQueries({ queryKey: ledgerQueryKey(owner, 'identity', resource), refetchType: 'none' })
    if (owner !== identity.value) throw Error('会话已变化，请重新读取个人设置')
    return result
  }
  return {
    updateHomePreset: (preset: Parameters<typeof profileApi.updateHomePreset>[0]) =>
      change(config => profileApi.updateHomePreset(preset, config), 'profile'),
    async updateProfile(value: Parameters<typeof profileApi.update>[0]) {
      const owner = identity.value
      const result = await change(config => profileApi.update(value, config), 'profile')
      await client.cancelQueries({ queryKey: identityQueries.profile(owner).queryKey })
      client.setQueryData(identityQueries.profile(owner).queryKey, result)
      return result
    },
    uploadAvatar: (file: File) => change(config => profileApi.uploadAvatar(file, config)),
    createToken: (value: CreateTokenRequest) => change(config => apiTokenApi.create(value, config), 'tokens'),
    deleteToken: (id: number) => change(config => apiTokenApi.delete(id, config), 'tokens'),
  }
}
