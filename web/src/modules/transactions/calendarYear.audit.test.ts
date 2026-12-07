import { afterEach, expect, it, vi } from 'vitest'
import { groupTransactions } from './groupTransactions'
import type { Transaction } from './api'

afterEach(() => vi.useRealTimers())

it('F25 distinguishes identical month/day groups across years and preserves yesterday at the year boundary', () => {
  vi.useFakeTimers().setSystemTime(new Date(2026, 0, 1, 12))
  const rows = [
    { id: 'today', type: 'expense', amount: 1, transaction_date: '2026-01-01T10:00:00' },
    { id: 'yesterday', type: 'expense', amount: 2, transaction_date: '2025-12-31T10:00:00' },
    { id: 'old', type: 'income', amount: 3, transaction_date: '2025-01-01T10:00:00' },
    { id: 'older', type: 'expense', amount: 4, transaction_date: '2024-01-01T10:00:00' },
  ] as Transaction[]
  expect(groupTransactions(rows).map(group => group.dayLabel)).toEqual([
    '今天', '昨天', '2025年01月01日', '2024年01月01日',
  ])
  expect(groupTransactions(rows).map(group => [group.totalIncome, group.totalExpense])).toEqual([[0, 1], [0, 2], [3, 0], [0, 4]])
})
