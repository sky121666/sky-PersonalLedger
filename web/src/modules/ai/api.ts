import type { AxiosRequestConfig } from 'axios'
import { z } from 'zod'
import {
  listAIProviderPresets, listAIProviders, createAIProvider, updateAIProvider, deleteAIProvider, testAIProvider,
  listAIReports, getAIReport, generateAIReport, deleteAIReport, getAIReportSchedule,
  updateAIReportSchedule, triggerAIReportSchedule,
} from '@/contracts/generated/ledger'
import { AIReportType } from '@/contracts/generated/model'
import type {
  AIProvider as ProviderDTO, AIReport as ReportDTO, SaveAIProviderRequest,
  GenerateAIReportRequest, UpdateAIReportScheduleRequest,
} from '@/contracts/generated/model'
export type { AIProviderPreset, AIReportScheduleSettings, AIReportScheduleRunResult } from '@/contracts/generated/model'

export type AIProvider = Omit<ProviderDTO, 'user_id' | 'api_key'>
export type AIReport = Omit<ReportDTO, 'user_id'>
export type SaveAIProviderParams = SaveAIProviderRequest & { enabled: boolean }
export type GenerateAIReportParams = Omit<GenerateAIReportRequest, 'report_type' | 'mask_names'> & { report_type: string; mask_names?: boolean }
const reportType = z.enum(AIReportType)

export const aiApi = {
  async listProviderPresets(config?: AxiosRequestConfig) {
    return (await listAIProviderPresets(config)).data
  },

  async listProviders(config?: AxiosRequestConfig): Promise<AIProvider[]> {
    return (await listAIProviders(config)).data
  },

  async createProvider(params: SaveAIProviderParams, config?: AxiosRequestConfig): Promise<AIProvider> {
    return (await createAIProvider(params, config)).data
  },

  async updateProvider(id: string, params: SaveAIProviderParams, config?: AxiosRequestConfig): Promise<AIProvider> {
    return (await updateAIProvider(id, params, config)).data
  },

  async deleteProvider(id: string, config?: AxiosRequestConfig): Promise<void> {
    await deleteAIProvider(id, config)
  },

  async testProvider(id: string, config?: AxiosRequestConfig) {
    return (await testAIProvider(id, { ...config, timeout: 15_000 })).data
  },

  async listReports(config?: AxiosRequestConfig): Promise<AIReport[]> {
    return (await listAIReports(config)).data
  },

  async getReport(id: string, config?: AxiosRequestConfig): Promise<AIReport> {
    return (await getAIReport(id, config)).data
  },

  async generateReport(params: GenerateAIReportParams, config?: AxiosRequestConfig): Promise<AIReport> {
    const body: GenerateAIReportRequest = { ...params, report_type: reportType.parse(params.report_type) }
    return (await generateAIReport(body, { ...config, timeout: 60_000 })).data
  },

  async deleteReport(id: string, config?: AxiosRequestConfig): Promise<void> {
    await deleteAIReport(id, config)
  },

  async getScheduleSettings(config?: AxiosRequestConfig) {
    return (await getAIReportSchedule(config)).data
  },

  async updateScheduleSettings(params: UpdateAIReportScheduleRequest, config?: AxiosRequestConfig) {
    return (await updateAIReportSchedule(params, config)).data
  },

  async triggerSchedule(config?: AxiosRequestConfig) {
    return (await triggerAIReportSchedule(config)).data
  }
}
