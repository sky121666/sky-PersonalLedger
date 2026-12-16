import type { AxiosRequestConfig } from 'axios'
import { getProfile, updateHomePreset, updateProfile, uploadAvatar } from '@/contracts/generated/ledger'
import type { HomePreset, UpdateProfileRequest } from '@/contracts/generated/model'

export const profileApi = {
  get: async (config?: AxiosRequestConfig) => (await getProfile(config)).data,
  updateHomePreset: async (preset: HomePreset, config?: AxiosRequestConfig) =>
    (await updateHomePreset({ home_preset: preset }, config)).data,
  update: async (value: UpdateProfileRequest, config?: AxiosRequestConfig) => (await updateProfile(value, config)).data,
  uploadAvatar: async (file: File, config?: AxiosRequestConfig) => (await uploadAvatar({ file }, config)).data,
}
