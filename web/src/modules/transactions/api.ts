import type { AxiosRequestConfig } from 'axios'
import {
  listTransactions, getTransaction, createTransaction, updateTransaction, deleteTransaction, batchDeleteTransactions,
} from '@/contracts/generated/ledger'
import type {
  Transaction as TransactionDto, TransactionDetail as TransactionDetailDto,
  TransactionListResponseData, ListTransactionsParams, CreateTransactionRequest, UpdateTransactionRequest,
} from '@/contracts/generated/model'

type NullableReference = 'member_id' | 'paid_by_member_id' | 'reminder_id' | 'lending_id' | 'debt_operation_id' | 'recurring_id'
type OptionalMetadata = 'user_id' | 'created_at' | 'updated_at'
export type Transaction = Omit<TransactionDto, NullableReference | OptionalMetadata | 'spending_amount' | 'account' | 'category' | 'to_account'> &
  Partial<Pick<TransactionDto, OptionalMetadata>> &
  { [Key in NullableReference]?: TransactionDto[Key] | null } & {
  readonly spending_amount?: TransactionDto['spending_amount'] | null
  account?: Pick<NonNullable<TransactionDto['account']>, 'id' | 'name' | 'type' | 'icon' | 'color'>
  category?: Pick<NonNullable<TransactionDto['category']>, 'id' | 'name' | 'type' | 'icon' | 'color'>
  to_account?: Pick<NonNullable<TransactionDto['to_account']>, 'id' | 'name'>
  account_name?: string
  category_name?: string
  category_icon?: string
  category_color?: string
}

export type TransactionListResponse = Omit<TransactionListResponseData, 'list'> & {
  list: Transaction[]
}

export type TransactionListParams = ListTransactionsParams
export type CreateTransactionParams = CreateTransactionRequest
export type TransactionDetail = Transaction & Pick<TransactionDetailDto, 'edit_version'>
export type UpdateTransactionParams = UpdateTransactionRequest

export const transactionApi = {
  async getList(params?: TransactionListParams, config?: AxiosRequestConfig): Promise<TransactionListResponse> {
    return (await listTransactions(params, config)).data
  },

  async getById(id: string, config?: AxiosRequestConfig): Promise<TransactionDetail> {
    return (await getTransaction(id, config)).data
  },

  async create(params: CreateTransactionParams, config?: AxiosRequestConfig): Promise<TransactionDetail> {
    return (await createTransaction(params, config)).data
  },

  async update(id: string, params: UpdateTransactionParams, config?: AxiosRequestConfig): Promise<TransactionDetail> {
    return (await updateTransaction(id, params, config)).data
  },

  async delete(id: string, expectedRevision: string, config?: AxiosRequestConfig): Promise<void> {
    await deleteTransaction(id, { expected_revision: expectedRevision }, config)
  },

  async batchDelete(ids: string[], expectedRevisions: Record<string, string>, config?: AxiosRequestConfig): Promise<void> {
    await batchDeleteTransactions({ ids, expected_revisions: expectedRevisions }, config)
  }
}
