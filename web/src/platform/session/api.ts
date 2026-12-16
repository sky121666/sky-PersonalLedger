import type { AxiosRequestConfig } from 'axios'

import {
  getAuthStatus, initializeAuth, login, refreshAuth, logout,
  changePassword, getProfile, updateProfile,
} from '@/contracts/generated/ledger'
import type { AuthTokens, AuthStatusResponseData, HomePreset } from '@/contracts/generated/model'
import { setupAccessConfig } from '@/utils/setupAccess'
import { browserAuthMutation } from '@/utils/browserAuthQueue'
import { getSessionPort } from '@/platform/session/port'

export type AuthStatus = AuthStatusResponseData
export type AuthResponse = AuthTokens

export interface UserProfile {
  id: number
  username: string
  nickname: string
  email: string
  avatar: string
  bio: string
  created_at: string
  home_preset?: HomePreset
  last_login_at?: string
}

export interface UpdateProfileRequest {
  nickname: string
  email: string
  avatar: string
  bio: string
}

export const authApi = {
  async getStatus(): Promise<AuthStatus> {
    return (await getAuthStatus()).data
  },

  init(password: string): Promise<AuthResponse> {
    const config = boundBrowserSession(setupAccessConfig())
    return browserAuthMutation(async () => (await initializeAuth({ password }, undefined, config)).data)
  },

  login(password: string): Promise<AuthResponse> {
    const config = boundBrowserSession()
    return browserAuthMutation(async () => (await login({ password }, undefined, config)).data)
  },

  refresh(silent = false): Promise<AuthResponse> {
    const config = boundBrowserSession(silent ? { headers: { 'X-Session-Bootstrap': '1' } } : undefined)
    return browserAuthMutation(async () => (await refreshAuth({}, undefined, config)).data)
  },

  logout(): Promise<void> {
    return browserAuthMutation(async () => { await logout(undefined, withBrowserSession()) })
  },

  async changePassword(oldPassword: string, newPassword: string): Promise<void> {
    await changePassword({
      old_password: oldPassword,
      new_password: newPassword
    })
  },

  async getProfile(): Promise<UserProfile> {
    return (await getProfile()).data
  },

  async updateProfile(data: UpdateProfileRequest): Promise<UserProfile> {
    return (await updateProfile(data)).data
  }
}

function boundBrowserSession(config?: AxiosRequestConfig): AxiosRequestConfig {
  // Bind before queuing: a delayed dispatch still belongs to its originating
  // session, even when a login/logout has already changed the store generation.
  return { ...withBrowserSession(config), _sessionGeneration: getSessionPort().sessionGeneration } as AxiosRequestConfig
}

function withBrowserSession(config: AxiosRequestConfig = {}): AxiosRequestConfig {
  return {
    ...config,
    headers: {
      ...config.headers,
      'X-Refresh-Token-Mode': 'cookie'
    }
  }
}
