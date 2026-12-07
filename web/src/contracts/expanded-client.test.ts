import { beforeEach, expect, test } from 'vitest'
import type { InternalAxiosRequestConfig } from 'axios'
import { bindSessionPort } from '@/platform/session/port'
import { aiReport, backupArchive, debtOperation, netWorth, reminder } from './testing/wireFixtures'

const requests: InternalAxiosRequestConfig[] = []
let responseBody: unknown

async function client() {
  const modulePath = './generated/ledger'
  return import(modulePath) as Promise<typeof import('./generated/ledger')>
}

const options = {
  adapter: async (config: InternalAxiosRequestConfig) => {
    requests.push(config)
    return { data: responseBody, status: 200, statusText: 'OK', headers: {}, config }
  }
}

beforeEach(() => {
  requests.splice(0)
  responseBody = { code: 0, message: 'ok' }
  bindSessionPort({ accessToken: null, sessionGeneration: 0, refresh: async () => false, clearSession() {}, onExpired() {} })
})

test('cookie login and refresh forward explicit mode and CSRF headers through the real mutator', async () => {
  const api = await client()
  expect(api.login).toBeTypeOf('function')
  responseBody = { code: 0, message: 'ok', data: { access_token: 'access', expires_in: 900 } }
  expect(await api.login({ password: 'password-1' }, { 'X-Refresh-Token-Mode': 'cookie' }, options)).toEqual(responseBody)
  await api.refreshAuth({}, { 'X-Refresh-Token-Mode': 'cookie', 'X-CSRF-Token': 'csrf-1' }, options)
  expect(requests[0]?.url).toBe('/auth/login')
  expect(requests[0]?.headers.get('X-Refresh-Token-Mode')).toBe('cookie')
  expect(requests[1]?.url).toBe('/auth/refresh')
  expect(requests[1]?.headers.get('X-CSRF-Token')).toBe('csrf-1')
  expect(JSON.parse(requests[1]?.data)).toEqual({})
})

test('repeated debt payments and reversals preserve the original caller keys rather than synthesizing new identities', async () => {
  const api = await client()
  expect(api.payDebt).toBeTypeOf('function')
  const payment = {
    account_id: 'debt-1', source_kind: 'external' as const, amount: 12.34,
    allocations: [{ plan_id: 'plan-1', principal: 12.34 }], idempotency_key: 'payment-key-1'
  }
  responseBody = { code: 0, message: 'ok', data: debtOperation }
  await api.payDebt(payment, options)
  await api.payDebt(payment, options)
  responseBody = { code: 0, message: 'ok', data: { ...debtOperation, kind: 'reversal', reversal_of: 'operation/1' } }
  await api.reverseDebtOperation('operation/1', { idempotency_key: 'reverse-key-1' }, options)
  await api.reverseDebtOperation('operation/1', { idempotency_key: 'reverse-key-1' }, options)
  expect(requests.map(request => JSON.parse(request.data).idempotency_key)).toEqual([
    'payment-key-1', 'payment-key-1', 'reverse-key-1', 'reverse-key-1'
  ])
  expect(JSON.parse(requests[0]?.data).amount).toBe(12.34)
  expect(requests[2]?.url).toBe('/debt/operations/operation%2F1/reverse')
  expect(JSON.parse(requests[2]?.data)).toEqual({ idempotency_key: 'reverse-key-1' })
})

test('reminder payments retain their original key and explicit spending-policy version on the wire', async () => {
  const api = await client()
  expect(api.recordReminderPayment).toBeTypeOf('function')
  const body = {
    amount: 12.34, principal_amount: 10, interest_amount: 2.34, account_id: 'cash-1',
    idempotency_key: 'existing-key', spending_policy_version: 1 as const,
    principal_spending_mode: 'on_payment' as const, interest_spending_mode: 'already_recorded' as const
  }
  responseBody = { code: 0, message: 'ok', data: reminder }
  await api.recordReminderPayment('reminder-1', body, options)
  expect(JSON.parse(requests[0]?.data)).toEqual(body)
})

test('net-worth decisions keep separate source and representation hashes and a zero numeric revision', async () => {
  const api = await client()
  expect(api.decideNetWorth).toBeTypeOf('function')
  const body = {
    source_type: 'reminder' as const, source_id: 'reminder-1', source_revision: 'a'.repeat(64),
    expected_revision: 0, decision: 'represented' as const, represented_by_type: 'account' as const,
    represented_by_id: 'account-1', represented_by_revision: 'b'.repeat(64)
  }
  responseBody = { code: 0, message: 'ok', data: netWorth }
  await api.decideNetWorth(body, options)
  expect(JSON.parse(requests[0]?.data)).toEqual(body)
})

test('backup download returns a raw JSON archive rather than a success envelope or Blob', async () => {
  const api = await client()
  expect(api.createBackup).toBeTypeOf('function')
  responseBody = backupArchive
  expect(await api.createBackup(options)).toEqual(responseBody)
  expect(requests[0]?.url).toBe('/backup')
  expect(requests[0]?.method).toBe('get')
  expect(requests[0]?.responseType).not.toBe('blob')
})

test('raw backup handling still rejects business errors and does not loosen other endpoints', async () => {
  const api = await client()
  responseBody = { code: 50304, message: '备份暂不可用' }
  await expect(api.createBackup(options)).rejects.toMatchObject({ message: '备份暂不可用', status: 200, code: 50304 })
  responseBody = backupArchive
  await expect(api.getNetWorth(options)).rejects.toMatchObject({ message: 'Request failed', status: 200 })
})

test('AI generation and reading stay separate HTTP operations without parsing the embedded JSON strings', async () => {
  const api = await client()
  expect(api.generateAIReport).toBeTypeOf('function')
  responseBody = { code: 0, message: 'created', data: aiReport }
  expect(await api.generateAIReport({ report_type: 'monthly', period_start: '2026-10-01', period_end: '2026-10-31', mask_names: null }, options)).toEqual(responseBody)
  expect(await api.getAIReport('report-1', options)).toEqual(responseBody)
  expect(requests.map(request => [request.method, request.url])).toEqual([
    ['post', '/ai/reports/generate'], ['get', '/ai/reports/report-1']
  ])
})

test('account logs retain page queries and decimal balances inside the paginated wire envelope', async () => {
  const api = await client()
  const log = {
    id: 'log-1', user_id: 1, account_id: 'account/1', type: 'expense', amount: 12.34,
    balance_before: 20, balance_after: 7.66, transaction_id: 'transaction-1',
    remark: '', created_at: '2026-11-04T00:00:00Z'
  }
  responseBody = { code: 0, message: 'ok', data: { list: [log], total: 1, page: 2, page_size: 50 } }
  expect(await api.listAccountLogs({ page: 2, page_size: 50 }, options)).toEqual(responseBody)
  expect(await api.listAccountLogsByAccount('account/1', { page: 2, page_size: 50 }, options)).toEqual(responseBody)
  expect(requests.map(request => request.url)).toEqual(['/account-logs', '/account-logs/account/account%2F1'])
  expect(requests.map(request => request.params)).toEqual([{ page: 2, page_size: 50 }, { page: 2, page_size: 50 }])
})

test('net-worth reads retain unknown amounts as null and the complete wire envelope', async () => {
  const api = await client()
  responseBody = { code: 0, message: 'ok', data: netWorth }
  const wire = await api.getNetWorth(options)
  expect(wire).toEqual(responseBody)
  expect(wire.data.extended_net_worth).toBeNull()
  expect(wire.data.candidates[0]?.amount).toBeNull()
  expect(wire.data.candidates[0]?.decision_revision).toBe(0)
})
