import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { createPendingRepayment, readPendingRepayment, startPendingRepaymentAttempt, isDefinitiveRepaymentRejection, isDebtWriteRejection } from './index'

const { identity } = vi.hoisted(() => ({
  identity: { origin: 'http://ledger.invalid', apiBase: '/api/v1', userId: 1 as number | null, sessionGeneration: 0 },
}))
vi.mock('@/platform/query', () => ({ currentQueryIdentity: () => ({ ...identity }) }))

let entries: Map<string, string>
beforeEach(() => {
  entries = new Map()
  identity.userId = 1
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('还款记录所属账本', () => {
  it('旧无 owner 记录保留原 key/payload/attempt，但禁止再次发送', () => {
    const key = '11111111-1111-4111-8111-111111111111'
    const payload = { amount: 50, record_date: '2026-10-15T08:30', create_transaction: false }
    const storageKey = 'personal-ledger:pending-repayment:v1:lending:loan'
    const raw = JSON.stringify({ version: 1, kind: 'lending', targetId: 'loan', key, payload, attempt: 3 })
    entries.set(storageKey, raw)
    const record = readPendingRepayment<typeof payload>('lending', 'loan')!
    expect(record).toMatchObject({ key, payload, attempt: 3 })
    expect(() => startPendingRepaymentAttempt('lending', 'loan', record)).toThrow(/所属|身份/)
    expect(entries.get(storageKey)).toBe(raw)
  })

  it('身份变化不消费或重发另一用户的待确认还款', () => {
    const pending = createPendingRepayment('lending', 'loan', { amount: 50, record_date: '2026-11-04' })
    const original = entries.get('personal-ledger:pending-repayment:v1:lending:loan')
    identity.userId = 2
    expect(() => startPendingRepaymentAttempt('lending', 'loan', pending)).toThrow(/所属|身份|用户/)
    expect(entries.get('personal-ledger:pending-repayment:v1:lending:loan')).toBe(original)
  })

  it('同一用户续期后仍按原 payload 和 key 增加 attempt', () => {
    const payload = { amount: 50, record_date: '2026-10-15T08:30' }
    const pending = createPendingRepayment('lending', 'loan', payload)
    identity.sessionGeneration += 1
    const attempted = startPendingRepaymentAttempt('lending', 'loan', pending)
    expect(attempted).toMatchObject({ key: pending.key, payload, attempt: 1 })
  })

  it('尚未确认用户时不建立可发送的还款记录', () => {
    identity.userId = null
    expect(() => createPendingRepayment('lending', 'loan', { amount: 50, record_date: '2026-11-04' })).toThrow(/用户|身份/)
    expect(entries.size).toBe(0)
  })

  it('未登录身份不能确认带有无效 owner 的旧记录', () => {
    identity.userId = null
    const storageKey = 'personal-ledger:pending-repayment:v1:lending:loan'
    const raw = JSON.stringify({ version: 1, kind: 'lending', targetId: 'loan',
      key: '11111111-1111-4111-8111-111111111111', payload: { amount: 50, record_date: '2026-11-04' }, attempt: 3,
      owner: { origin: 'http://ledger.invalid', apiBase: '/api/v1', userId: null } })
    entries.set(storageKey, raw)
    const pending = readPendingRepayment('lending', 'loan')!
    expect(() => startPendingRepaymentAttempt('lending', 'loan', pending)).toThrow(/身份|用户|账本/)
    expect(entries.get(storageKey)).toBe(raw)
  })

  it.each([{ status: 429 }, { status: 409, code: 40903 }])('保留限流或幂等冲突的未确认请求：%j', error => {
    expect(isDefinitiveRepaymentRejection(error)).toBe(false)
  })
})

describe('财务操作拒绝来源', () => {
  it.each([400, 404, 409, 422])('续期 HTTP %s 不能作为原分期或还款请求的明确拒绝', status => {
    const failure = new SessionUnavailableError(status)
    expect(failure.status).toBe(status)
    expect(isDebtWriteRejection(failure)).toBe(false)
    expect(isDefinitiveRepaymentRejection(failure)).toBe(false)
  })

  it.each([400, 404, 409, 422])('原业务 HTTP %s 仍按明确拒绝处理', status => {
    expect(isDebtWriteRejection({ status })).toBe(true)
    expect(isDefinitiveRepaymentRejection({ status })).toBe(true)
  })
})
