import { expect, it } from 'vitest'
import type { Transaction } from './api'
import { transactionDisplayAmount, transactionSpendingNote } from './spending'

const payment = { type: 'expense', amount: 1020, spending_policy_version: 1, spending_amount: 20 } as Transaction

it('labels actual payment separately from consumption in either list scope', () => {
  expect(transactionDisplayAmount(payment)).toBe(1020)
  expect(transactionDisplayAmount(payment, 'statistics')).toBe(20)
  expect(transactionSpendingNote(payment)).toBe('计入消费 ¥20.00')
  expect(transactionSpendingNote(payment, 'statistics')).toBe('实际付款 ¥1,020.00')
})

it('keeps an explicit zero, legacy full amount, and malformed v1 consumption distinct', () => {
  expect(transactionDisplayAmount({ ...payment, spending_amount: 0 }, 'statistics')).toBe(0)
  expect(transactionDisplayAmount({ ...payment, spending_policy_version: 0, spending_amount: 0 }, 'statistics')).toBe(1020)
  expect(transactionDisplayAmount({ ...payment, spending_amount: null }, 'statistics')).toBeNull()
  expect(transactionSpendingNote({ ...payment, spending_amount: null })).toBe('计入消费 待确认')
})
