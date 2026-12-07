import type { AxiosRequestConfig } from 'axios'
import { listReminders, getReminder, createReminder, updateReminder, deleteReminder, toggleReminder, recordReminderPayment, getReminderDebtSummary } from '@/contracts/generated/ledger'
import type { PatchReminderRequest, RecordReminderPaymentRequest, Reminder as WireReminder, ReminderDebtSummary } from '@/contracts/generated/model'
import { currentQueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { debtApi } from './debtApi'

export type LoanType = WireReminder['loan_type']
export type PrincipalSpendingMode = 'repayment' | 'on_payment'
export type InterestSpendingMode = 'new_expense' | 'already_recorded'

export interface ReminderPaymentPolicy {
  spending_policy_version: 1
  principal_spending_mode: PrincipalSpendingMode
  interest_spending_mode: InterestSpendingMode
}

async function requireSpendingPolicy(config?: AxiosRequestConfig) {
  const identity = currentQueryIdentity()
  const requestOptions = { ...sessionRequestOptions(identity), ...config }
  const capabilities = await debtApi.capabilities(requestOptions)
  const current = currentQueryIdentity()
  if (current.userId !== identity.userId || current.sessionGeneration !== identity.sessionGeneration) {
    throw Error('当前用户身份已变化，尚未发送提醒操作')
  }
  if (capabilities?.reminder_spending_policy_version !== 1) {
    throw Object.assign(new Error('当前服务尚未确认支持新付款消费口径，未发送付款。请更新服务后重试，不会自动按旧口径付款。'), { status: 409 })
  }
  return requestOptions
}

export interface Reminder {
  id: string
  name: string
  account_id?: string
  loan_type: LoanType
  payment_day: number
  billing_day?: number
  advance_days: number
  amount?: number
  principal?: number
  current_balance?: number
  interest_rate?: number
  total_interest?: number
  total_paid: number
  interest_paid: number
  start_date?: string
  target_date?: string
  paid_off_at?: string
  color: string
  remark: string
  evidence: string
  is_enabled: boolean
  created_at: string
  account?: { id: string; name: string }
  principal_spending_mode?: PrincipalSpendingMode | ''
}

export interface CreateReminderParams {
  name: string
  account_id?: string
  loan_type: LoanType
  payment_day: number
  billing_day?: number
  advance_days?: number
  amount?: number
  principal?: number
  current_balance?: number
  interest_rate?: number
  total_interest?: number
  start_date?: string
  target_date?: string
  color?: string
  remark?: string
  evidence?: string
  principal_spending_mode?: PrincipalSpendingMode | ''
}

export type UpdateReminderParams = PatchReminderRequest

export type DebtSummary = ReminderDebtSummary

function reminderModel(row: WireReminder): Reminder {
  const mode = row.principal_spending_mode
  if (mode !== undefined && mode !== '' && mode !== 'repayment' && mode !== 'on_payment') {
    throw Error('当前提醒的本金消费口径尚不支持，请更新服务后重试')
  }
  return {
    ...row, account_id: row.account_id ?? undefined, billing_day: row.billing_day ?? undefined,
    amount: row.amount ?? undefined, principal: row.principal ?? undefined, current_balance: row.current_balance ?? undefined,
    interest_rate: row.interest_rate ?? undefined, total_interest: row.total_interest ?? undefined,
    start_date: row.start_date ?? undefined, target_date: row.target_date ?? undefined, paid_off_at: row.paid_off_at ?? undefined,
    principal_spending_mode: mode,
  }
}

export const reminderApi = {
  async getList(accountId?: string, config?: AxiosRequestConfig): Promise<Reminder[]> {
    const result = (await listReminders(accountId ? { account_id: accountId } : undefined, config)).data
    return Array.isArray(result) ? result.map(reminderModel) : []
  },

  async getById(id: string, config?: AxiosRequestConfig): Promise<Reminder> {
    return reminderModel((await getReminder(id, config)).data)
  },

  async create(params: CreateReminderParams, config?: AxiosRequestConfig): Promise<Reminder> {
    const payload = { ...params }
    const requestOptions = payload.principal_spending_mode !== undefined ? await requireSpendingPolicy(config) : config
    return reminderModel((await createReminder(payload, requestOptions)).data)
  },

  async update(id: string, params: UpdateReminderParams, config?: AxiosRequestConfig): Promise<Reminder> {
    const payload = { ...params }
    const requestOptions = payload.principal_spending_mode !== undefined ? await requireSpendingPolicy(config) : config
    return reminderModel((await updateReminder(id, payload, requestOptions)).data)
  },

  async delete(id: string, config?: AxiosRequestConfig): Promise<void> {
    await deleteReminder(id, config)
  },

  async toggle(id: string, config?: AxiosRequestConfig): Promise<Reminder> {
    return reminderModel((await toggleReminder(id, config)).data)
  },

  async recordPayment(
    id: string,
    amount: number,
    accountId?: string,
    principalAmount?: number,
    interestAmount?: number,
    idempotencyKey?: string,
    policy?: ReminderPaymentPolicy,
    config?: AxiosRequestConfig
  ): Promise<Reminder> {
    const payload: RecordReminderPaymentRequest = {
      amount,
      account_id: accountId,
      principal_amount: principalAmount,
      interest_amount: interestAmount,
      idempotency_key: idempotencyKey,
      ...policy,
    }
    let requestOptions = config
    if (policy !== undefined) {
      if (policy.spending_policy_version !== 1
        || !['repayment', 'on_payment'].includes(policy.principal_spending_mode)
        || !['new_expense', 'already_recorded'].includes(policy.interest_spending_mode)
        || !accountId) {
        throw Object.assign(new Error('新付款需要有效的本金、利息消费口径及付款账户，尚未发送。'), { status: 400 })
      }
      requestOptions = await requireSpendingPolicy(config)
    }
    return reminderModel((await recordReminderPayment(id, payload, requestOptions)).data)
  },

  async getDebtSummary(config?: AxiosRequestConfig): Promise<DebtSummary> {
    return (await getReminderDebtSummary(config)).data
  }
}
