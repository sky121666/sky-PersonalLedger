import type { AxiosRequestConfig } from 'axios'
import { z } from 'zod'
import {
  archiveAccount,
  createAccount,
  deleteAccount,
  getAccount,
  listAccounts,
  sortAccounts,
  updateAccount,
} from '@/contracts/generated/ledger'
import {
  AccountType,
  DebtTrackingMode,
  type Account as AccountDto,
  type AccountListResponseData,
  type CreateAccountRequest,
  type UpdateAccountRequest,
} from '@/contracts/generated/model'

export type { AccountType } from '@/contracts/generated/model'
export { DEBT_ACCOUNT_TYPES, isDebtAccount } from '@/utils/accountTypeRules'

type OptionalAccountField = 'payment_day' | 'billing_day' | 'credit_limit' | 'interest_rate'
  | 'start_date' | 'target_date' | 'paid_off_at' | 'remark' | 'debt_tracking_mode'
  | 'unplanned_debt' | 'unapplied_payment' | 'debt_unclassified'

export type Account = Omit<AccountDto, OptionalAccountField | 'user_id' | 'created_at' | 'updated_at'>
  & Partial<Pick<AccountDto, OptionalAccountField>>

export type AccountListResponse = Omit<AccountListResponseData, 'list'> & { list: Account[] }

export type CreateAccountParams = Omit<CreateAccountRequest, 'initial_balance' | 'debt_tracking_mode'> & {
  initial_balance: number
  debt_tracking_mode?: 'managed'
}

export type UpdateAccountParams = UpdateAccountRequest

const accountSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  type: z.enum(AccountType),
  initial_balance: z.number(),
  current_balance: z.number(),
  is_archived: z.boolean(),
  icon: z.string().optional(),
  color: z.string().optional(),
  total_paid: z.number().optional(),
  sort_order: z.number().int().optional(),
  payment_day: z.number().int().nullish(),
  billing_day: z.number().int().nullish(),
  credit_limit: z.number().nullish(),
  interest_rate: z.number().nullish(),
  start_date: z.string().nullish(),
  target_date: z.string().nullish(),
  paid_off_at: z.string().nullish(),
  remark: z.string().optional(),
  debt_tracking_mode: z.enum(DebtTrackingMode).optional(),
  unplanned_debt: z.number().optional(),
  unapplied_payment: z.number().optional(),
  debt_unclassified: z.number().optional(),
})
const accountListSchema = z.object({
  list: z.array(accountSchema),
  total_assets: z.number(),
  total_liabilities: z.number(),
  net_assets: z.number().optional(),
})

function accountResponseData<Response extends { data?: unknown }>(wire: Response, data: z.ZodType): Response['data'] {
  const result = z.object({ code: z.literal(0), message: z.string().optional(), data }).safeParse(wire)
  if (!result.success) throw Error('账户响应格式异常，请刷新后重试。')
  return wire.data
}

export const accountApi = {
  async getList(includeArchived = false, config?: AxiosRequestConfig): Promise<AccountListResponse> {
    const wire = await listAccounts({ include_archived: includeArchived }, {
      ...config,
      params: { ...config?.params, include_archived: includeArchived },
    })
    return accountResponseData(wire, accountListSchema)
  },

  async getById(id: string, config?: AxiosRequestConfig): Promise<Account> {
    return accountResponseData(await getAccount(id, config), accountSchema)
  },

  async create(params: CreateAccountParams): Promise<Account> {
    return accountResponseData(await createAccount(params), accountSchema)
  },

  async update(id: string, params: UpdateAccountParams): Promise<Account> {
    return accountResponseData(await updateAccount(id, params), accountSchema)
  },

  async delete(id: string): Promise<void> {
    accountResponseData(await deleteAccount(id), z.null().optional())
  },

  async archive(id: string, isArchived: boolean): Promise<void> {
    accountResponseData(await archiveAccount(id, { is_archived: isArchived }), z.null().optional())
  },

  async updateSort(ids: string[]): Promise<void> {
    accountResponseData(await sortAccounts({ ids }), z.null().optional())
  },
}
