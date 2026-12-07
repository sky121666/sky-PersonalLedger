import type { AxiosRequestConfig } from 'axios'
import type { Transaction } from './api'
import { listTemplates, createTemplate, deleteTemplate, applyTemplate } from '@/contracts/generated/ledger'
import type {
  QuickTemplate as QuickTemplateDto, CreateTemplateRequest as CreateTemplateDto, ApplyTemplateRequest as ApplyTemplateDto,
} from '@/contracts/generated/model'

export type QuickTemplate = QuickTemplateDto
export type CreateTemplateRequest = CreateTemplateDto & { amount: number }
export type ApplyTemplateRequest = Omit<ApplyTemplateDto, 'idempotency_key'> & Partial<Pick<ApplyTemplateDto, 'idempotency_key'>>

export const templateApi = {
  async list(config?: AxiosRequestConfig): Promise<QuickTemplate[]> {
    return (await listTemplates(config)).data.list || []
  },

  async create(data: CreateTemplateRequest, config?: AxiosRequestConfig): Promise<QuickTemplate> {
    return (await createTemplate(data, config)).data
  },

  async delete(id: string, config?: AxiosRequestConfig): Promise<void> {
    await deleteTemplate(id, config)
  },

  async apply(id: string, data: ApplyTemplateRequest, config?: AxiosRequestConfig): Promise<Transaction> {
    return (await applyTemplate(id, data as ApplyTemplateDto, config)).data
  },
}
