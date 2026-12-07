import type { AxiosRequestConfig } from 'axios'
import {
  previewTransactionImport, getTransactionImport, getRecentTransactionImport,
  listTransactionImports, validateTransactionImport, commitTransactionImport, rollbackTransactionImport,
} from '@/contracts/generated/ledger'
export type { TransactionImportRow, TransactionImportPreview, TransactionImportPreviewStatus as TransactionImportStatus } from '@/contracts/generated/model'

export const transactionImportApi = {
  preview: async (file: File, config?: AxiosRequestConfig) => (await previewTransactionImport({ file }, config)).data,
  get: async (id: string, config?: AxiosRequestConfig) => (await getTransactionImport(id, config)).data,
  recent: async (config?: AxiosRequestConfig) => (await getRecentTransactionImport(config)).data,
  list: async (config?: AxiosRequestConfig) => (await listTransactionImports({ limit: 64 }, config)).data,
  validate: async (id: string, config?: AxiosRequestConfig) => (await validateTransactionImport(id, config)).data,
  commit: async (id: string, config?: AxiosRequestConfig) => (await commitTransactionImport(id, config)).data,
  rollback: async (id: string, config?: AxiosRequestConfig) => (await rollbackTransactionImport(id, config)).data,
}
