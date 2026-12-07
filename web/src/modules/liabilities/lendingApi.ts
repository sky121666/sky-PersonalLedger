import type { AxiosRequestConfig } from 'axios'
import { listLendings, getLending, createLending, updateLending, deleteLending, recordLendingRepayment, listLendingRecords, getLendingSummary } from '@/contracts/generated/ledger'
import type { PatchLendingRequest, Lending as WireLending, LendingRecord as WireLendingRecord, LendingSummary as WireLendingSummary } from '@/contracts/generated/model'

export interface Lending {
  id: string
  user_id: number
  type: 'lend_out' | 'borrow_in'
  contact_name: string
  contact_phone?: string
  contact_remark?: string
  principal: number
  interest_rate?: number
  current_balance: number
  total_repaid: number
  lend_date: string
  due_date?: string
  settled_at?: string
  account_id?: string
  remark?: string
  evidence?: string
  is_settled: boolean
  created_at: string
  updated_at: string
  account?: any
}

export interface LendingRecord {
  id: string
  lending_id: string
  user_id: number
  type: 'repay' | 'additional'
  amount: number
  record_date: string
  account_id?: string
  transaction_id?: string
  remark?: string
  evidence?: string
  created_at: string
  updated_at: string
  account?: any
  transaction?: any
}

export type LendingSummary = WireLendingSummary

export interface CreateLendingParams {
  idempotency_key?: string
  type: 'lend_out' | 'borrow_in'
  contact_name: string
  contact_phone?: string
  contact_remark?: string
  principal: number
  interest_rate?: number
  lend_date: string
  due_date?: string
  account_id?: string
  remark?: string
  evidence?: string
  create_transaction?: boolean
}

export type UpdateLendingParams = PatchLendingRequest

export interface RecordRepaymentParams {
  idempotency_key?: string
  amount: number
  record_date: string
  account_id?: string
  remark?: string
  evidence?: string
  create_transaction?: boolean
}

function lendingModel(row: WireLending): Lending {
  return { ...row, interest_rate: row.interest_rate ?? undefined, due_date: row.due_date ?? undefined,
    settled_at: row.settled_at ?? undefined, account_id: row.account_id ?? undefined }
}

function recordModel(row: WireLendingRecord): LendingRecord {
  const type = row.type
  if (type !== 'repay' && type !== 'additional') throw Error('当前服务返回的借贷记录类型尚不支持')
  return { ...row, type, account_id: row.account_id ?? undefined, transaction_id: row.transaction_id ?? undefined }
}

export const lendingApi = {
  async list(includeSettled = false, config?: AxiosRequestConfig): Promise<Lending[]> {
    return ((await listLendings({ include_settled: includeSettled }, config)).data ?? []).map(lendingModel)
  },

  async getById(id: string, config?: AxiosRequestConfig): Promise<Lending> {
    return lendingModel((await getLending(id, config)).data)
  },

  async create(params: CreateLendingParams, config?: AxiosRequestConfig): Promise<Lending> {
    if (!params.idempotency_key) throw Error('借贷创建缺少原请求标识，尚未发送')
    return lendingModel((await createLending({ ...params, idempotency_key: params.idempotency_key }, config)).data)
  },

  async update(id: string, params: UpdateLendingParams, config?: AxiosRequestConfig): Promise<Lending> {
    return lendingModel((await updateLending(id, params, config)).data)
  },

  async delete(id: string, config?: AxiosRequestConfig): Promise<void> {
    await deleteLending(id, config)
  },

  async recordRepayment(id: string, params: RecordRepaymentParams, config?: AxiosRequestConfig): Promise<Lending> {
    return lendingModel((await recordLendingRepayment(id, params, config)).data)
  },

  async getRecords(id: string, config?: AxiosRequestConfig): Promise<LendingRecord[]> {
    return ((await listLendingRecords(id, config)).data ?? []).map(recordModel)
  },

  async getSummary(config?: AxiosRequestConfig): Promise<LendingSummary> {
    return (await getLendingSummary(config)).data
  }
}
