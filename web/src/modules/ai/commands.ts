import type { AxiosRequestConfig } from 'axios'
import { useQueryClient } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { aiApi, type GenerateAIReportParams, type SaveAIProviderParams } from './api'

export function useAICommands() {
  const client = useQueryClient()
  const identity = useQueryIdentity()
  async function change<Result>(operation: (config: AxiosRequestConfig) => Promise<Result>, resource?: string) {
    const owner = identity.value
    if (owner.userId === null) throw Error('当前用户尚未确认')
    let result: Result
    try {
      result = await operation(sessionRequestOptions(owner))
    } finally {
      if (resource) await client.invalidateQueries({ queryKey: ledgerQueryKey(owner, 'ai', resource), refetchType: 'none' })
    }
    if (owner !== identity.value) throw Error('会话已变化，请重新读取 AI 状态')
    return result
  }
  return {
    createProvider: (params: SaveAIProviderParams) => change(config => aiApi.createProvider(params, config), 'providers'),
    updateProvider: (id: string, params: SaveAIProviderParams) => change(config => aiApi.updateProvider(id, params, config), 'providers'),
    deleteProvider: (id: string) => change(config => aiApi.deleteProvider(id, config), 'providers'),
    testProvider: (id: string) => change(config => aiApi.testProvider(id, config)),
    generateReport: (params: GenerateAIReportParams) => change(config => aiApi.generateReport(params, config), 'reports'),
    deleteReport: (id: string) => change(config => aiApi.deleteReport(id, config), 'reports'),
  }
}
