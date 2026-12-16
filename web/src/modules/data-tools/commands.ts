import type { AxiosRequestConfig } from 'axios'
import { useQueryClient } from '@tanstack/vue-query'
import { invalidateLedgerChange, ledgerQueryKey, useQueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { transactionImportApi, type TransactionImportPreview } from './importApi'
import { reconciliationApi, type ReconciliationRequest } from './reconciliationApi'
import { backupApi } from './backupApi'
import { dataToolsQueries } from './queries'

export function useDataToolsCommands() {
  const client = useQueryClient()
  const identity = useQueryIdentity()
  async function importChange(
    operation: (config: AxiosRequestConfig) => Promise<TransactionImportPreview>,
    changesLedger = false,
  ) {
    const owner = identity.value
    if (owner.userId === null) throw Error('当前用户尚未确认')
    let result: TransactionImportPreview
    try {
      result = await operation(sessionRequestOptions(owner))
      if (owner !== identity.value) throw Error('会话已变化，请重新读取导入状态')
      await client.cancelQueries({ queryKey: ledgerQueryKey(owner, 'dataTools', 'import', { id: result.id }) })
      if (owner !== identity.value) throw Error('会话已变化，请重新读取导入状态')
      client.setQueryData(dataToolsQueries.importDetail(owner, result.id).queryKey, result)
    } finally {
      await client.invalidateQueries({ queryKey: ledgerQueryKey(owner, 'dataTools', 'imports') })
      if (changesLedger) await invalidateLedgerChange(client, owner, { kind: 'transaction' })
    }
    if (owner !== identity.value) throw Error('会话已变化，请重新读取导入状态')
    return result
  }
  async function backupChange<Result>(operation: (config: AxiosRequestConfig) => Promise<Result>, resource?: string) {
    const owner = identity.value
    if (owner.userId === null) throw Error('当前用户尚未确认')
    const result = await operation(sessionRequestOptions(owner))
    if (resource) await client.invalidateQueries({ queryKey: ledgerQueryKey(owner, 'dataTools', resource) })
    if (owner !== identity.value) throw Error('会话已变化，请重新读取备份设置')
    return result
  }
  return {
    imports: {
      preview: (file: File, accountId?: string) => importChange(config => transactionImportApi.preview(file, config, accountId)),
      validate: (id: string) => importChange(config => transactionImportApi.validate(id, config)),
      commit: (id: string) => importChange(config => transactionImportApi.commit(id, config), true),
      reconcile: (id: string, data: ReconciliationRequest) => importChange(async config => {
        const result = await reconciliationApi.commit(id, data, config)
        if (result?.id !== id || result.status !== 'committed') throw Error('对账结果未确认')
        return result
      }, true),
      rollback: (id: string) => importChange(config => transactionImportApi.rollback(id, config), true),
    },
    backup: {
      download: () => backupChange(config => backupApi.download(config)),
      save: (value: Parameters<typeof backupApi.save>[0]) => backupChange(config => backupApi.save(value, config), 'backupSettings'),
      trigger: () => backupChange(config => backupApi.trigger(config), 'backupFiles'),
    },
  }
}
