import { isDebtAccount } from '@/utils/accountTypeRules'
import type { AccountLog } from './logApi'

export { formatMoney as money } from '@/shared/formatMoney'
export function balancePresentation(value: number, type?: string) {
  if (!type || !isDebtAccount(type)) return { label: '当前余额', amount: value }
  return { label: value < 0 ? (type === 'credit' ? '溢缴款' : '信用余额') : '当前欠款', amount: Math.abs(value) }
}
export function logTypeLabel(type: string) {
  const labels: Record<string, string> = { income: '收入', expense: '支出', transfer_in: '转入', transfer_out: '转出', rollback: '撤销', rollback_expense: '撤销支出', rollback_income: '撤销收入', adjustment: '调整' }
  return labels[type] || '余额变动'
}
// Display the actual snapshot delta, never derive a new historical balance from log.amount.
export function logPresentation(log: Pick<AccountLog, 'type' | 'balance_before' | 'balance_after'>, type?: string) {
  const delta = (Math.round(log.balance_after * 100) - Math.round(log.balance_before * 100)) / 100
  const amount = Math.abs(delta)
  const debt = !!type && isDebtAccount(type)
  const tone = !type || !delta ? 'neutral' : (debt ? delta < 0 : delta > 0) ? 'positive' : 'negative'
  let label = type ? logTypeLabel(log.type) : '余额变动'
  let sign = delta < 0 ? '−' : delta > 0 ? '+' : ''
  if (debt && delta) {
    if (log.balance_before >= 0 && log.balance_after >= 0) label = delta > 0 ? '欠款增加' : '欠款减少'
    else if (log.balance_before <= 0 && log.balance_after <= 0) {
      label = `${type === 'credit' ? '溢缴款' : '信用余额'}${delta > 0 ? '减少' : '增加'}`
      sign = delta > 0 ? '−' : '+'
    }
    else { label = log.type === 'transfer_in' && delta < 0 ? '还款' : log.type === 'adjustment' ? '调整' : '余额变动'; sign = '' }
  }
  return { label, amount, sign, tone }
}
