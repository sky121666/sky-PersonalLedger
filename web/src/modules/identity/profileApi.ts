import type { AxiosRequestConfig } from 'axios'
import { getProfile, updateProfile, uploadAvatar } from '@/contracts/generated/ledger'
import type { UpdateProfileRequest } from '@/contracts/generated/model'

export const profileApi = {
  get: async (config?: AxiosRequestConfig) => (await getProfile(config)).data,
  update: async (value: UpdateProfileRequest, config?: AxiosRequestConfig) => (await updateProfile(value, config)).data,
  uploadAvatar: async (file: File, config?: AxiosRequestConfig) => (await uploadAvatar({ file }, config)).data,
}
