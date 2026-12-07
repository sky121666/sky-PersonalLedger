import type { AxiosRequestConfig } from 'axios'
import { listApiTokens, createApiToken, deleteApiToken } from '@/contracts/generated/ledger'
import type { CreateApiTokenRequest, ApiTokenScope } from '@/contracts/generated/model'
export type { ApiTokenSummary as APIToken, CreatedApiToken as APITokenResponse, ApiTokenScope as APITokenScope } from '@/contracts/generated/model'
export type CreateTokenRequest = CreateApiTokenRequest & { scopes: ApiTokenScope[] }

export const apiTokenApi = {
  async list(config?: AxiosRequestConfig) {
    return (await listApiTokens(config)).data
  },

  async create(data: CreateTokenRequest, config?: AxiosRequestConfig) {
    return (await createApiToken(data, config)).data
  },

  async delete(id: number, config?: AxiosRequestConfig): Promise<void> {
    await deleteApiToken(id, config)
  }
}
