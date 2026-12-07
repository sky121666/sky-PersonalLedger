import type { Transaction } from './api'

export function hasSpendingPolicy(transaction: Transaction) {
  return transaction.type === 'expense' && transaction.spending_policy_version === 1
}

export function transactionSpendingAmount(transaction: Transaction): number | null {
  if (!hasSpendingPolicy(transaction)) return transaction.amount
  const value = transaction.spending_amount
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function transactionDisplayAmount(transaction: Transaction, scope?: string): number | null {
  return scope === 'statistics' ? transactionSpendingAmount(transaction) : transaction.amount
}

export function transactionSpendingNote(transaction: Transaction, scope?: string, visible = true): string {
  if (!hasSpendingPolicy(transaction)) return ''
  const value = scope === 'statistics' ? transaction.amount : transactionSpendingAmount(transaction)
  const amount = !visible ? '****' : value === null ? '待确认' : `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `${scope === 'statistics' ? '实际付款' : '计入消费'} ${amount}`
}
