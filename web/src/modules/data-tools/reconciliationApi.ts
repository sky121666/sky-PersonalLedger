import type { AxiosRequestConfig } from 'axios'
import { commitImportReconciliation, getImportReconciliation } from '@/contracts/generated/ledger'
import type { TransactionImportReconciliationRequest } from '@/contracts/generated/model'

export type {
  TransactionImportReviewRow as BillRow,
  TransactionImportReconciliation as ReconciliationPage,
  TransactionImportDecision as Decision,
  TransactionImportReconciliationRequest as ReconciliationRequest,
  TransactionImportPreview as BillResult,
} from '@/contracts/generated/model'

export const pageSize = 10

function batch(id: string) {
  if (!id.trim() || id === '.' || id === '..') throw Error('导入批次无效')
  return id
}

export const reconciliationApi = {
  async page(id: string, offset: number, config: AxiosRequestConfig) {
    return (await getImportReconciliation(batch(id), { offset, limit: pageSize }, config)).data
  },
  async commit(id: string, data: TransactionImportReconciliationRequest, config: AxiosRequestConfig) {
    return (await commitImportReconciliation(batch(id), data, config)).data
  },
}
