import { describe, expect, it } from 'vitest'
import { debtBalanceBreakdown } from './debtBalancePresentation'

const parts = { balance: 100, principal: 60, interest: 20, unplanned: 20, unapplied: 0 }

describe('debtBalanceBreakdown', () => {
  it('reconciles positive parts to the original balance and never includes paid', () => {
    const value = debtBalanceBreakdown(parts)
    expect(value).toMatchObject({ balance: 100, gross: 100, net: 100, difference: 0, reconciled: true, segmentable: true, anomalies: [] })
    // `paid` is not an input at all: cumulative paid can never enter the balance.
    expect('paid' in value).toBe(false)
    expect(value.segments.map(segment => segment.key)).toEqual(['principal', 'interest', 'unplanned'])
    expect(value.segments.reduce((sum, segment) => sum + segment.ratio, 0)).toBeCloseTo(1)
  })

  it('deducts unapplied payments but never allows segments to be drawn from them', () => {
    const value = debtBalanceBreakdown({ ...parts, unapplied: 10 })
    expect(value.net).toBe(90)
    expect(value.difference).toBe(10)
    expect(value.reconciled).toBe(false)
    expect(value.segmentable).toBe(false)
    // Raw parts are still retained for fallback rendering.
    expect(value.segments.reduce((sum, segment) => sum + segment.amount, 0)).toBe(value.gross)
  })

  it('surfaces negative parts and keeps the original balance intact', () => {
    const value = debtBalanceBreakdown({ balance: 100, principal: -5, interest: 20, unplanned: 20, unapplied: 0 })
    expect(value.principal).toBe(-5)
    expect(value.gross).toBe(35)
    expect(value.balance).toBe(100)
    expect(value.anomalies).toContain('待还本金为负')
    expect(value.reconciled).toBe(false)
    expect(value.segmentable).toBe(false)
  })

  it('flags a full mismatch with the difference while retaining original figures', () => {
    const value = debtBalanceBreakdown({ ...parts, balance: 130 })
    expect(value.difference).toBe(30)
    expect(value.anomalies).toContain('构成合计与账户欠款不一致')
    expect(value.balance).toBe(130)
    expect(value.segmentable).toBe(false)
  })

  it('rejects a negative unapplied payment from segments', () => {
    const value = debtBalanceBreakdown({ ...parts, unapplied: -10 })
    expect(value.anomalies).toContain('未分配付款为负')
    expect(value.segmentable).toBe(false)
  })

  it('reports clean but empty segments on an empty managed account', () => {
    const value = debtBalanceBreakdown({ balance: 0, principal: 0, interest: 0, unplanned: 0, unapplied: 0 })
    expect(value.segments.every(segment => segment.ratio === 0)).toBe(true)
    expect(value.reconciled).toBe(true)
    expect(value.segmentable).toBe(true)
  })
})
