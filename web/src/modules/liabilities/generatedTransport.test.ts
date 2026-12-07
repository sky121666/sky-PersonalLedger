import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import client from '@/platform/http/client'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity, ledgerQueryClient } from '@/platform/query'
import { debtApi, debtCommands, lendingApi, lendingCommands, reminderApi, type DebtCommand, type PendingRepayment } from './index'

const capabilities = { contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true,
  managed_accounts: 'new_accounts_only', external_cash_interest: false, operation_history: true, reminder_spending_policy_version: 1 }
const policy = { spending_policy_version: 1, principal_spending_mode: 'repayment', interest_spending_mode: 'new_expense' } as const
const originalAdapter = client.defaults.adapter
const session = { userId: 7, sessionGeneration: 3, accessToken: 'fixture' }
let requests: { url: string; method: string; data: unknown; generation: number | undefined }[]
let responseData: unknown

beforeEach(() => {
  requests = []
  responseData = { id: 'receipt' }
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({ get userId() { return session.userId }, get sessionGeneration() { return session.sessionGeneration },
    accessToken: 'fixture', refresh: async () => false, clearSession() {}, onExpired() {} })
  client.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    requests.push({ url: config.url!, method: config.method!, data: config.data ? JSON.parse(config.data) : undefined,
      generation: (config as AxiosRequestConfig & { _sessionGeneration?: number })._sessionGeneration })
    return { config, status: 200, statusText: 'OK', headers: {},
      data: { code: 0, data: config.url === '/debt/capabilities' ? capabilities : responseData } } satisfies AxiosResponse
  }
})

afterEach(() => {
  client.defaults.adapter = originalAdapter
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
})

describe('负债生成请求的真实 HTTP 传输边界', () => {
  const cases: { command: DebtCommand; url: string; body: unknown }[] = [
    { command: { kind: 'plan', target: 'standalone', payload: { name: '分期', scope: 'standalone', original_principal: 100,
      opening_principal: 80, booked_interest: 0, estimated_interest: 2 } },
    url: '/debt/plans', body: { name: '分期', scope: 'standalone', original_principal: 100, opening_principal: 80,
      booked_interest: 0, estimated_interest: 2, idempotency_key: 'original-key' } },
    { command: { kind: 'payment', target: 'card', payload: { account_id: 'card', source_kind: 'account',
      source_account_id: 'cash', amount: 12, allocations: [{ plan_id: 'plan', principal: 10, booked_interest: 2, cash_interest: 0 }],
      unplanned_amount: 0, unapplied_amount: 0, occurred_at: '2026-11-04T01:00:00.000Z' } },
    url: '/debt/payments', body: { account_id: 'card', source_kind: 'account', source_account_id: 'cash', amount: 12,
      allocations: [{ plan_id: 'plan', principal: 10, booked_interest: 2, cash_interest: 0 }], unplanned_amount: 0,
      unapplied_amount: 0, occurred_at: '2026-11-04T01:00:00.000Z', idempotency_key: 'original-key' } },
    { command: { kind: 'allocation', target: 'receipt/1', payload: { allocations: [], unplanned_amount: 12, replace_operation_id: 'old' } },
      url: '/debt/operations/receipt%2F1/allocations', body: { allocations: [], unplanned_amount: 12,
        replace_operation_id: 'old', idempotency_key: 'original-key' } },
    { command: { kind: 'interest', target: 'plan/1', payload: { amount: 2, occurred_at: '2026-11-04T01:00:00.000Z' } },
      url: '/debt/plans/plan%2F1/interest', body: { amount: 2, occurred_at: '2026-11-04T01:00:00.000Z', idempotency_key: 'original-key' } },
    { command: { kind: 'reversal', target: 'receipt/1', payload: {} },
      url: '/debt/operations/receipt%2F1/reverse', body: { idempotency_key: 'original-key' } },
  ]
  it.each(cases)('$command.kind 保留原 payload/key 且只发送契约字段', async ({ command, url, body }) => {
    await debtApi.send(command, 'original-key')
    await debtApi.send(command, 'original-key')
    expect(requests).toEqual([
      { url, method: 'post', data: body, generation: 3 },
      { url, method: 'post', data: body, generation: 3 },
    ])
  })

  it('分期能力缺失阻止专用命令，不能回退旧付款入口', async () => {
    vi.spyOn(debtApi, 'capabilities').mockResolvedValue({ ...capabilities, explicit_allocation: false })
    await expect(debtCommands.send({ ...cases[1]!.command, key: 'original-key' }, 7)).rejects.toThrow(/支持/)
    expect(requests).toEqual([])
  })

  it('外部资金不能发送当前服务不支持的现金利息', async () => {
    await expect(debtCommands.send({ kind: 'payment', target: 'card', key: 'original-key',
      payload: { account_id: 'card', source_kind: 'external', amount: 12,
        allocations: [{ plan_id: 'plan', principal: 10, booked_interest: 0, cash_interest: 2 }],
        unplanned_amount: 0, unapplied_amount: 0 } }, 7)).rejects.toThrow(/现金利息/)
    expect(requests.map(request => request.url)).toEqual(['/debt/capabilities'])
  })

  it('提醒策略付款沿用完整本金、利息与原 key', async () => {
    await reminderApi.recordPayment('reminder/1', 12, 'cash', 10, 2, 'original-key', policy)
    expect(requests).toEqual([
      { url: '/debt/capabilities', method: 'get', data: undefined, generation: 3 },
      { url: '/reminders/reminder%2F1/payment', method: 'post', generation: 3,
        data: { amount: 12, account_id: 'cash', principal_amount: 10, interest_amount: 2, idempotency_key: 'original-key', ...policy } },
    ])
  })

  it.each(['create', 'update', 'payment'] as const)('能力读取完成时切换会话，不向新用户发送旧提醒 %s', async action => {
    const readCapabilities = debtApi.capabilities.bind(debtApi)
    vi.spyOn(debtApi, 'capabilities').mockImplementation(async config => {
      const result = await readCapabilities(config)
      session.userId = 8
      session.sessionGeneration += 1
      return result
    })
    const write = action === 'create'
      ? () => reminderApi.create({ name: '提醒', loan_type: 'other', payment_day: 1, principal_spending_mode: 'repayment' })
      : action === 'update'
        ? () => reminderApi.update('reminder', { principal_spending_mode: 'repayment' })
        : () => reminderApi.recordPayment('reminder', 12, 'cash', 10, 2, 'original-key', policy)
    await expect(write()).rejects.toThrow(/会话|身份/)
    expect(requests.map(request => request.url)).toEqual(['/debt/capabilities'])
  })

  it('借贷创建及还款保留原时间、金额、key 和零值', async () => {
    await lendingApi.create({ type: 'lend_out', contact_name: '模拟联系人', principal: 12,
      lend_date: '2026-11-04T01:00:00.000Z', create_transaction: false, idempotency_key: 'creation-key' })
    await lendingApi.recordRepayment('loan/1', { amount: 12, record_date: '2026-10-15T08:30',
      create_transaction: false, idempotency_key: 'repayment-key' })
    expect(requests).toEqual([
      { url: '/lendings', method: 'post', generation: 3, data: { type: 'lend_out', contact_name: '模拟联系人', principal: 12,
        lend_date: '2026-11-04T01:00:00.000Z', create_transaction: false, idempotency_key: 'creation-key' } },
      { url: '/lendings/loan%2F1/repay', method: 'post', generation: 3,
        data: { amount: 12, record_date: '2026-10-15T08:30', create_transaction: false, idempotency_key: 'repayment-key' } },
    ])
  })

  it('未知借贷记录类型不能被当成已支持的还款记录', async () => {
    responseData = [{ id: 'record', type: 'future_adjustment' }]
    await expect(lendingApi.getRecords('loan')).rejects.toThrow(/类型|支持/)
  })

  it.each(['missing', 'different-user', 'different-origin', 'different-api'] as const)('历史借贷 pending owner 为 %s 时，公开命令不触达 HTTP', async kind => {
    const identity = currentQueryIdentity()
    const pending: PendingRepayment<{ amount: number; record_date: string }> = {
      key: 'original-key', payload: { amount: 20, record_date: '2026-10-15T08:30' }, attempt: 3,
      owner: kind === 'missing' ? undefined : { userId: kind === 'different-user' ? 8 : 7,
        origin: kind === 'different-origin' ? 'http://another.invalid' : identity.origin,
        apiBase: kind === 'different-api' ? '/api/v2' : '/api/v1' },
    }
    const original = JSON.stringify(pending)
    await expect(lendingCommands.repay('loan', pending)).rejects.toThrow(/身份|账本/)
    expect(requests).toEqual([])
    expect(JSON.stringify(pending)).toBe(original)
  })
})
