import type { AxiosRequestConfig } from 'axios'
import { z } from 'zod'
import client from '@/platform/http/client'
import { TransactionType, type ExportTransactionsCsvParams } from '@/contracts/generated/model'
import { formatLocalDate } from '@/utils/localDate'

export type ExportFilter = Omit<ExportTransactionsCsvParams, 'type'> & { type?: string }
const transactionType = z.enum(TransactionType)

export const dataExportApi = {
  csv(filter?: ExportFilter, config?: AxiosRequestConfig) {
    const params: ExportTransactionsCsvParams = {
      ...(filter?.start_date ? { start_date: filter.start_date } : {}),
      ...(filter?.end_date ? { end_date: filter.end_date } : {}),
      ...(filter?.type ? { type: transactionType.parse(filter.type) } : {}),
      ...(filter?.account_id ? { account_id: filter.account_id } : {}),
    }
    return client.get<Blob>('/export/transactions/csv', { ...config, params, responseType: 'blob' })
  },
  async downloadCSV(filter?: ExportFilter): Promise<void> {
    const response = await dataExportApi.csv(filter)
    const downloadUrl = window.URL.createObjectURL(response.data)
    const anchor = document.createElement('a')
    anchor.href = downloadUrl
    anchor.download = `transactions_${formatLocalDate()}.csv`
    document.body.appendChild(anchor)
    try {
      anchor.click()
    } finally {
      document.body.removeChild(anchor)
      window.URL.revokeObjectURL(downloadUrl)
    }
  },
}
