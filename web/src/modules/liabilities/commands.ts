import { currentQueryIdentity, publishLedgerChange } from '@/platform/query'
import { assertPendingRepaymentOwner, type PendingRepayment } from './pendingRepayment'
import { debtApi, type DebtCommand } from './debtApi'
import { lendingApi, type CreateLendingParams, type UpdateLendingParams, type RecordRepaymentParams } from './lendingApi'
import { reminderApi, type CreateReminderParams, type UpdateReminderParams, type ReminderPaymentPolicy } from './reminderApi'
import { supportsDebtCommands } from './queries'

export interface ReminderRepaymentPayload {
  amount: number
  accountId: string
  principal: number
  interest: number
  policy?: ReminderPaymentPolicy
}

export const debtCommands = {
  async send(command: DebtCommand & { key: string }, userId: number) {
    const identity = currentQueryIdentity()
    if (identity.userId !== userId || userId <= 0) throw Error('当前用户身份已变化，尚未发送分期操作')
    const capabilities = await debtApi.capabilities()
    if (!supportsDebtCommands(capabilities)) throw Object.assign(Error('当前服务未确认支持分期操作，尚未发送'), { status: 409 })
    if (currentQueryIdentity().sessionGeneration !== identity.sessionGeneration || currentQueryIdentity().userId !== userId) {
      throw Error('当前用户身份已变化，尚未发送分期操作')
    }
    if (command.kind === 'payment' && command.payload.source_kind === 'external' && !capabilities.external_cash_interest
      && command.payload.allocations.some(part => part.cash_interest > 0)) {
      throw Object.assign(Error('当前服务不支持外部付款计入现金利息，尚未发送'), { status: 409 })
    }
    const result = await debtApi.send(command, command.key)
    const accountIds = command.kind === 'payment'
      ? [command.payload.account_id, command.payload.source_account_id].filter((value): value is string => !!value)
      : command.kind === 'plan' && command.payload.account_id ? [command.payload.account_id] : undefined
    void publishLedgerChange({ kind: 'debt', accountIds })
    return result
  },
}

export const reminderCommands = {
  async create(params: CreateReminderParams) {
    const result = await reminderApi.create(params)
    void publishLedgerChange({ kind: 'reminder' })
    return result
  },
  async update(id: string, params: UpdateReminderParams) {
    const result = await reminderApi.update(id, params)
    void publishLedgerChange({ kind: 'reminder' })
    return result
  },
  async delete(id: string) {
    await reminderApi.delete(id)
    void publishLedgerChange({ kind: 'reminder' })
  },
  async toggle(id: string) {
    const result = await reminderApi.toggle(id)
    void publishLedgerChange({ kind: 'reminder' })
    return result
  },
  async repay(id: string, pending: PendingRepayment<ReminderRepaymentPayload>) {
    assertPendingRepaymentOwner(pending)
    const payload = pending.payload
    const result = payload.policy
      ? await reminderApi.recordPayment(id, payload.amount, payload.accountId, payload.principal, payload.interest, pending.key, payload.policy)
      : await reminderApi.recordPayment(id, payload.amount, payload.accountId, payload.principal, payload.interest, pending.key)
    void publishLedgerChange({ kind: 'reminder', accountIds: [payload.accountId, result.account_id].filter((value): value is string => !!value) })
    return result
  },
}

export const lendingCommands = {
  async create(params: CreateLendingParams) {
    const result = await lendingApi.create(params)
    void publishLedgerChange({ kind: 'lending', accountIds: params.account_id ? [params.account_id] : undefined })
    return result
  },
  async update(id: string, params: UpdateLendingParams) {
    const result = await lendingApi.update(id, params)
    void publishLedgerChange({ kind: 'lending' })
    return result
  },
  async delete(id: string) {
    await lendingApi.delete(id)
    void publishLedgerChange({ kind: 'lending' })
  },
  async repay(id: string, pending: PendingRepayment<Omit<RecordRepaymentParams, 'idempotency_key'>>) {
    assertPendingRepaymentOwner(pending)
    const result = await lendingApi.recordRepayment(id, { ...pending.payload, idempotency_key: pending.key })
    void publishLedgerChange({ kind: 'lending', accountIds: pending.payload.account_id ? [pending.payload.account_id] : undefined })
    return result
  },
}
