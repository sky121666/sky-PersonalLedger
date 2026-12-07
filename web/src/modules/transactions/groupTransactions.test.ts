import { afterEach, describe, expect, it, vi } from 'vitest'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import type { Transaction } from './api'
import { groupTransactions } from './groupTransactions'

describe('transaction daily groups', () => {
  afterEach(() => { vi.useRealTimers() })
  it('keeps day order, sorts within each day, and excludes transfers from totals', () => {
    vi.useFakeTimers().setSystemTime(new Date(2026, 9, 28, 12))
    dayjs.locale('zh-cn')
    const items = [
      { id: 'old', transaction_date: '2026-10-28T08:00:00', type: 'expense', amount: 12 },
      { id: 'other', transaction_date: '2026-10-27T08:00:00', type: 'income', amount: 50 },
      { id: 'new', transaction_date: '2026-10-28T10:00:00', type: 'transfer', amount: 100 },
    ] as Transaction[]
    const groups = groupTransactions(items)
    expect(groups.map(group => group.dayLabel)).toEqual(['今天', '昨天'])
    expect(groups[0]?.items.map(item => item.id)).toEqual(['new', 'old'])
    expect(groups[0]).toMatchObject({ totalIncome: 0, totalExpense: 12 })
    expect(items.map(item => item.id)).toEqual(['old', 'other', 'new'])
  })

  it('uses explicit consumption including zero only for statistics subtotals and keeps ledger payments whole', () => {
    const items = [
      { id: 'mixed', transaction_date: '2026-11-03T09:00:00', type: 'expense', amount: 1020, spending_policy_version: 1, spending_amount: 20 },
      { id: 'principal', transaction_date: '2026-11-03T10:00:00', type: 'expense', amount: 1000, spending_policy_version: 1, spending_amount: 0 },
      { id: 'legacy', transaction_date: '2026-11-03T11:00:00', type: 'expense', amount: 30, spending_policy_version: 0, spending_amount: 0 },
    ] as Transaction[]
    expect(groupTransactions(items, 'statistics')[0]?.totalExpense).toBe(50)
    expect(groupTransactions(items)[0]?.totalExpense).toBe(2050)
    expect(items[0]?.amount).toBe(1020)
  })

  it('marks incomplete version 1 consumption instead of treating it as zero or full payment', () => {
    const rows = [
      { type: 'expense', transaction_date: '2026-11-03', amount: 1020, spending_policy_version: 1 },
      { type: 'expense', transaction_date: '2026-11-03', amount: 12 },
    ] as Transaction[]
    expect(groupTransactions(rows, 'statistics')[0]).toMatchObject({ totalExpense: 12, spendingUnavailable: true })
    expect(groupTransactions(rows)[0]).toMatchObject({ totalExpense: 1032, spendingUnavailable: false })
  })
})
