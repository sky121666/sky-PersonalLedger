import { describe, expect, it } from 'vitest'
import { balancePresentation, logPresentation } from './accountPresentation'
import type { AccountLog } from './logApi'
const log = (before: number, after: number, type: AccountLog['type'] = 'expense') => ({ balance_before: before, balance_after: after, type })
describe('account balance semantics', () => {
  it('keeps asset signs and displays debt and overpayment without changing values', () => {
    expect(balancePresentation(-20, 'bank_card')).toEqual({ label: '当前余额', amount: -20 })
    expect(balancePresentation(180, 'credit')).toEqual({ label: '当前欠款', amount: 180 })
    expect(balancePresentation(-320, 'credit')).toEqual({ label: '溢缴款', amount: 320 })
    expect(balancePresentation(-320, 'loan')).toEqual({ label: '信用余额', amount: 320 })
  })
  it('does not call an increase in debt income or render it green', () => {
    expect(logPresentation(log(180, 398), 'credit')).toMatchObject({ label: '欠款增加', amount: 218, tone: 'negative', sign: '+' })
    expect(logPresentation(log(398, 180, 'transfer_in'), 'credit')).toMatchObject({ label: '欠款减少', amount: 218, tone: 'positive', sign: '−' })
  })
  it('shows the entire crossing-zero movement without calling it a debt reduction', () => {
    expect(logPresentation(log(180, -320, 'transfer_in'), 'credit')).toMatchObject({ label: '还款', amount: 500, sign: '', tone: 'positive' })
    expect(logPresentation(log(180, -320, 'adjustment'), 'credit')).toMatchObject({ label: '调整', amount: 500 })
    expect(logPresentation(log(-320, -200), 'credit')).toMatchObject({ label: '溢缴款减少', amount: 120, tone: 'negative', sign: '−' })
    expect(logPresentation(log(0.3, 0.1), 'cash').amount).toBe(0.2)
  })
  it('does not infer debt semantics without the account type', () => {
    expect(logPresentation(log(180, 200), undefined)).toMatchObject({ label: '余额变动', tone: 'neutral' })
  })
})
