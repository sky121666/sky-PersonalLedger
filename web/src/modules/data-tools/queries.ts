import { computed, reactive } from 'vue'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { reconciliationApi } from './reconciliationApi'
import { backupApi } from './backupApi'
import { transactionImportApi } from './importApi'

export const dataToolsQueries = {
  backupSettings(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'dataTools', 'backupSettings'),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return backupApi.settings(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  backupFiles(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'dataTools', 'backupFiles'),
      enabled: identity.userId !== null,
      queryFn: async ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        const result = await backupApi.files(sessionRequestOptions(queryKey[1], signal))
        if (result.files !== null && !Array.isArray(result.files)) throw Error('备份文件列表格式无效，请重新读取')
        return { ...result, files: result.files ?? [] }
      },
    })
  },
  imports(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'dataTools', 'imports', { limit: 64 }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return transactionImportApi.list(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  importDetail(identity: QueryIdentity, id: string) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'dataTools', 'import', { id }),
      enabled: identity.userId !== null && !!id,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null || !queryKey[4].id) throw Error('导入批次尚未确认')
        return transactionImportApi.get(queryKey[4].id as string, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
}

export function useDataToolsReads() {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const active = reactive({ imports: false, backupFiles: false })
  const state = {
    imports: useQuery(computed(() => ({
      ...dataToolsQueries.imports(identity.value), enabled: active.imports && identity.value.userId !== null,
    }))),
    backupFiles: useQuery(computed(() => ({
      ...dataToolsQueries.backupFiles(identity.value), enabled: active.backupFiles && identity.value.userId !== null,
    }))),
  }
  return {
    state,
    backupSettings: () => client.fetchQuery({ ...dataToolsQueries.backupSettings(identity.value), staleTime: 0 }),
    backupFiles: () => {
      const options = dataToolsQueries.backupFiles(identity.value)
      void client.cancelQueries({ queryKey: options.queryKey })
      active.backupFiles = true
      return client.fetchQuery({ ...options, staleTime: 0 })
    },
    imports: () => {
      const options = dataToolsQueries.imports(identity.value)
      void client.cancelQueries({ queryKey: options.queryKey })
      active.imports = true
      return client.fetchQuery({ ...options, staleTime: 0 })
    },
    reconciliation: async (id: string, offset: number, signal: AbortSignal) => {
      const owner = identity.value
      if (owner.userId === null) throw Error('当前用户尚未确认')
      const page = await reconciliationApi.page(id, offset, sessionRequestOptions(owner, signal))
      if (owner !== identity.value) throw Error('会话已变化，请重新读取导入状态')
      return page
    },
    importDetail: (id: string) => client.fetchQuery({ ...dataToolsQueries.importDetail(identity.value, id), staleTime: 0 }),
  }
}
