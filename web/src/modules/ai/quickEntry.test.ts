import { describe, expect, it, vi } from 'vitest'
import { automaticTransaction, cents, recognize, transactionFor, type Candidate } from './quickEntry'
import { generatedRequest } from '@/platform/http/generatedRequest'

vi.mock('@/platform/http/generatedRequest', () => ({ generatedRequest: vi.fn() }))
const entry: Candidate = {
  account_id: 'a', type: 'expense', category_id: 'c', amount: '12.30', transaction_date: '2024-02-29',
  remark: '测试', auto_eligible: true, confidence: 0.95, warnings: [], duplicate: false, entry_key: 'entry-1', currency: 'CNY',
}
const categories = [{ id: 'c', type: 'expense' as const }]
const auto = (changes: Partial<Candidate> = {}, limit = '12.30') =>
  automaticTransaction({ ...entry, ...changes }, 'a', categories, limit)

describe('quick entry validation', () => {
  it('keeps the original local day, cents and key, omitting all model metadata', () => {
    expect(auto()).toEqual({ amount: 12.3, type: 'expense', account_id: 'a', category_id: 'c',
      remark: '测试', transaction_date: '2024-02-29', idempotency_key: 'entry-1' })
    expect(cents('0.01')).toBe(1)
    expect(cents('35184372088832.13')).toBe(0)
    expect(auto({ amount: '10000' }, '10000.00')).toBeTruthy()
  })
  it.each(['1e2', '-1', '0', '0.001', '12.299', '12.29', '10000.01', ' 12.30', '12.', '', 'NaN'])('rejects limit %s', limit => {
    expect(auto({}, limit)).toBeNull()
  })
  it.each([
    { duplicate: true }, { category_id: 'hidden' }, { category_id: undefined }, { currency: 'USD' },
    { amount: '0.0001' }, { amount: '0' }, { amount: '-1' }, { amount: '1e1' },
    { transaction_date: '2026-02-29' }, { transaction_date: '2026-11-31' }, { transaction_date: '0000-03-01' },
    { account_id: 'another' }, { entry_key: '  ' }, { entry_key: 'a'.repeat(129) }, { type: 'income' as const },
  ])('blocks invalid or mismatched transaction %j', change => {
    expect(auto(change)).toBeNull()
    expect(transactionFor({ ...entry, ...change }, 'a', categories)).toBeNull()
  })
  it.each([{ confidence: 0.9499 }, { warnings: ['核对'] }, { auto_eligible: false }])('requires review %j', change => {
    expect(auto(change)).toBeNull()
    expect(transactionFor({ ...entry, ...change }, 'a', categories)).toBeTruthy()
  })
  it('only allows automatic posting when both suggested fields match', () => {
    const suggestion = { source: 'history' as const, count: 2, account_id: 'a', category_id: 'c' }
    expect(auto({ suggestion })).toEqual(auto())
    expect(auto({ suggestion: { ...suggestion, account_id: 'b' } })).toBeNull()
    expect(auto({ suggestion: { ...suggestion, category_id: 'd' } })).toBeNull()
  })
  it.each([{ suggestion: { source: 'history', count: 1, account_id: 'a', category_id: 'c' } }, { auto_eligible: 1 }, { duplicate: undefined }, { confidence: '1' }, { warnings: null }, { type: 'transfer' }])('rejects malformed data %j', change => {
    vi.mocked(generatedRequest).mockResolvedValueOnce({ code: 0, data: { ...entry, ...change } })
    return expect(recognize({ userId: 1, sessionGeneration: 2, apiBase: '', origin: '' },
      new AbortController().signal, 'p', 'a', { text: '测试' })).rejects.toThrow('数据不完整')
  })
})
