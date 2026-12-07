import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import client from '@/platform/http/client'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { bindSessionPort } from '@/platform/session/port'
import type { Account as AccountDto, AccountLog as AccountLogDto } from '@/contracts/generated/model'
import { accountApi } from './api'
import { accountLogApi } from './logApi'

const account: AccountDto = {
  id: 'bank', user_id: 7, name: '日常卡', type: 'bank_card', icon: 'wallet', color: '#007aff',
  initial_balance: 100, current_balance: 120, payment_day: null, billing_day: null,
  credit_limit: null, interest_rate: null, total_paid: 0, start_date: null, target_date: null,
  paid_off_at: null, remark: '', is_archived: false, sort_order: 2, debt_tracking_mode: 'legacy',
  unplanned_debt: 0, unapplied_payment: 0, debt_unclassified: 0,
  created_at: '2026-11-04T00:00:00Z', updated_at: '2026-11-04T00:00:00Z',
}
const log: AccountLogDto = {
  id: 'log-1', user_id: 7, account_id: 'bank', type: 'rollback_expense', amount: 999,
  balance_before: 10.25, balance_after: 30.5, remark: '保留服务端历史快照',
  created_at: '2026-11-04T00:00:00Z', account,
}
let adapter: typeof client.defaults.adapter
let requests: InternalAxiosRequestConfig[]
let wire: unknown

function bindSession(sessionGeneration = 3) {
  bindSessionPort({ accessToken: null, userId: 7, sessionGeneration, refresh: async () => false,
    clearSession() {}, onExpired() {} })
}

beforeEach(() => {
  bindSession()
  requests = []
  wire = { code: 0, message: 'ok', data: account }
  adapter = client.defaults.adapter
  client.defaults.adapter = (async config => {
    requests.push(config)
    return { data: wire, status: 200, statusText: 'OK', headers: {}, config }
  }) satisfies AxiosAdapter
})
afterEach(() => { client.defaults.adapter = adapter })

describe('account module through the generated transport', () => {
  it('unwraps server totals without recomputing balances and retains query options', async () => {
    wire = { code: 0, message: 'ok', data: {
      list: [account], total_assets: 300, total_liabilities: 50, net_assets: 250,
    } }
    const controller = new AbortController()
    const result = await accountApi.getList(true, {
      ...sessionRequestOptions({ sessionGeneration: 3 }, controller.signal),
      params: { trace: 'fixture', include_archived: false },
    })
    expect(result).toEqual({ list: [account], total_assets: 300, total_liabilities: 50, net_assets: 250 })
    expect(requests[0]).toMatchObject({
      method: 'get', url: '/accounts', baseURL: '/api/v1',
      params: { trace: 'fixture', include_archived: true }, _sessionGeneration: 3,
    })
    expect(requests[0]?.signal).toBe(controller.signal)
  })

  it.each([
    { code: 0, data: undefined },
    { code: 0, data: { list: null, total_assets: 0, total_liabilities: 0, net_assets: 0 } },
    { code: 0, data: { list: [], total_assets: '300', total_liabilities: 0, net_assets: 0 } },
    { code: 0, data: { list: [{ ...account, current_balance: '120' }], total_assets: 0, total_liabilities: 0, net_assets: 0 } },
  ])('rejects an invalid account list instead of returning a successful cache value', async response => {
    wire = response
    await expect(accountApi.getList()).rejects.toThrow('账户响应格式异常')
  })

  it('encodes account identities and retains nullable metadata returned by the server', async () => {
    expect(await accountApi.getById('bank/legacy')).toEqual(account)
    expect(requests[0]?.url).toBe('/accounts/bank%2Flegacy')
  })

  it('sends the original account creation key and decimal payload on every retry', async () => {
    const payload = {
      idempotency_key: '11111111-1111-4111-8111-111111111111',
      name: '新账户', type: 'credit' as const, initial_balance: 123.45,
      debt_tracking_mode: 'managed' as const, remark: '原始内容',
    }
    await accountApi.create(payload)
    await accountApi.create(payload)
    expect(requests.map(request => JSON.parse(request.data))).toEqual([payload, payload])
    expect(requests[0]).toMatchObject({ method: 'post', url: '/accounts' })
    expect(requests[0]?.headers.get('Content-Type')).toBe('application/json')
  })

  it('uses PATCH and keeps explicit null separate from omitted account metadata', async () => {
    await accountApi.update('bank', { payment_day: null, remark: null, name: '保留其他元数据' })
    expect(requests[0]).toMatchObject({ method: 'patch', url: '/accounts/bank' })
    expect(JSON.parse(requests[0]?.data)).toEqual({
      payment_day: null, remark: null, name: '保留其他元数据',
    })
    expect(JSON.parse(requests[0]?.data)).not.toHaveProperty('billing_day')
  })

  it('validates command envelopes while retaining archive and sort payloads', async () => {
    wire = { code: 0, message: 'ok' }
    await expect(accountApi.delete('bank')).resolves.toBeUndefined()
    await expect(accountApi.archive('bank', true)).resolves.toBeUndefined()
    await expect(accountApi.updateSort(['archived', 'bank'])).resolves.toBeUndefined()
    expect(requests.map(request => [request.method, request.url])).toEqual([
      ['delete', '/accounts/bank'], ['patch', '/accounts/bank/archive'], ['put', '/accounts/sort'],
    ])
    expect(JSON.parse(requests[1]?.data)).toEqual({ is_archived: true })
    expect(JSON.parse(requests[2]?.data)).toEqual({ ids: ['archived', 'bank'] })
    wire = { code: 0, data: { unexpected: true } }
    await expect(accountApi.delete('bank')).rejects.toThrow('账户响应格式异常')
  })

  it('rejects a captured old generation before dispatch and preserves cancellation', async () => {
    const options = sessionRequestOptions({ sessionGeneration: 3 })
    bindSession(4)
    await expect(accountApi.getList(false, options)).rejects.toThrow()
    expect(requests).toHaveLength(0)
    const controller = new AbortController()
    controller.abort()
    await expect(accountApi.getList(false, sessionRequestOptions({ sessionGeneration: 4 }, controller.signal)))
      .rejects.toMatchObject({ name: 'CanceledError', code: 'ERR_CANCELED' })
    expect(requests).toHaveLength(0)
  })

  it('reads both generated log scopes with their pagination, signal and original balance snapshots', async () => {
    const data = { list: [log], total: 21, page: 2, page_size: 20 }
    wire = { code: 0, message: 'ok', data }
    const controller = new AbortController()
    const options = { ...sessionRequestOptions({ sessionGeneration: 3 }, controller.signal),
      params: { trace: 'fixture', page: 1 } }
    expect(await accountLogApi.getAll({ page: 2, page_size: 20 }, options)).toEqual(data)
    expect(await accountLogApi.getByAccountId('bank/legacy', { page: 2, page_size: 20 }, options)).toEqual(data)
    expect(requests.map(request => request.url)).toEqual(['/account-logs', '/account-logs/account/bank%2Flegacy'])
    for (const request of requests) {
      expect(request).toMatchObject({ method: 'get', _sessionGeneration: 3,
        params: { trace: 'fixture', page: 2, page_size: 20 } })
      expect(request.signal).toBe(controller.signal)
    }
  })

  it.each([
    undefined,
    { list: null, total: 0 },
    { list: [log], total: '21' },
    { list: [{ ...log, balance_after: '30.5' }], total: 21 },
  ])('rejects malformed log pages before they enter the infinite query cache', async data => {
    wire = { code: 0, message: 'ok', data }
    await expect(accountLogApi.getAll()).rejects.toThrow('账户流水响应格式异常')
  })
})
