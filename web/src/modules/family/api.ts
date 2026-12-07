import type { AxiosRequestConfig } from 'axios'
import {
  createFamilyMember, deleteFamilyMember, getFamilyStatistics, getFamilySummary, listFamilyMembers, updateFamilyMember,
} from '@/contracts/generated/ledger'
import type {
  FamilyMember as WireFamilyMember, FamilyStatistics as WireFamilyStatistics, FamilySummary as WireFamilySummary,
  UpdateFamilyMemberRequest,
} from '@/contracts/generated/model'

export type FamilyMember = Omit<WireFamilyMember, 'user_id' | 'created_at' | 'updated_at'>
export type SaveFamilyMemberParams = UpdateFamilyMemberRequest
export type FamilySummary = Omit<WireFamilySummary, 'period' | 'label'> & Partial<Pick<WireFamilySummary, 'period' | 'label'>>
export type FamilyStatistics = Omit<WireFamilyStatistics, 'period' | 'label'> & Partial<Pick<WireFamilyStatistics, 'period' | 'label'>>
export type { FamilyMemberSummary, FamilyStatisticsCategory, FamilyStatisticsMember } from '@/contracts/generated/model'

export const familyApi = {
  async listMembers(config?: AxiosRequestConfig): Promise<FamilyMember[]> {
    return (await listFamilyMembers(config)).data
  },
  async createMember(params: SaveFamilyMemberParams, config?: AxiosRequestConfig): Promise<FamilyMember> {
    return (await createFamilyMember({
      name: params.name,
      ...(params.relationship !== undefined ? { relationship: params.relationship } : {}),
      ...(typeof params.avatar === 'string' ? { avatar: params.avatar } : {}),
      ...(params.color !== undefined ? { color: params.color } : {}),
    }, config)).data
  },
  async updateMember(id: string, params: SaveFamilyMemberParams, config?: AxiosRequestConfig): Promise<FamilyMember> {
    return (await updateFamilyMember(id, params, config)).data
  },
  async deleteMember(id: string, config?: AxiosRequestConfig): Promise<void> {
    await deleteFamilyMember(id, config)
  },
  async getSummary(month?: string, config?: AxiosRequestConfig): Promise<FamilySummary> {
    const params = { ...config?.params, ...(month ? { month } : {}) }
    return (await getFamilySummary(params, config?.params ? { ...config, params } : config)).data
  },
  async getStatistics(month?: string, config?: AxiosRequestConfig): Promise<FamilyStatistics> {
    const params = { ...config?.params, ...(month ? { month } : {}) }
    return (await getFamilyStatistics(params, config?.params ? { ...config, params } : config)).data
  },
}
