import { describe, expect, it } from 'vitest'
import { familyAttribution } from './presentation'

describe('familyAttribution', () => {
  it('splits a month into precise cent-based assigned/unassigned shares', () => {
    const value = familyAttribution(100, [40.5, 9.5])
    expect(value).toMatchObject({ total: 100, assigned: 50, unassigned: 50, totalCents: 10000,
      assignedCents: 5000, unassignedCents: 5000, hasSpending: true, consistent: true, anomaly: '' })
    expect(value.assignedRatio + value.unassignedRatio).toBe(1)
  })

  it('keeps shares non-negative and free of float residue on an empty month', () => {
    const value = familyAttribution(0, [0])
    expect(value).toMatchObject({ assigned: 0, unassigned: 0, assignedRatio: 0, unassignedRatio: 0, hasSpending: false, consistent: true })
    const residue = familyAttribution(0.03, [0.01, 0.02])
    expect(residue.unassigned).toBe(0)
    expect(residue.unassignedCents).toBe(0)
    expect(residue.unassignedRatio).toBe(0)
    expect(residue.consistent).toBe(true)
  })

  it('does not silently clamp member totals above the month total to 100% assigned', () => {
    const value = familyAttribution(10, [12, 3])
    // Real figures are kept; the UI hides the ratio bar when inconsistent.
    expect(value.assigned).toBe(15)
    expect(value.unassigned).toBe(0)
    expect(value.consistent).toBe(false)
    expect(value.anomaly).toBe('成员合计超出家庭总额')
    expect(value.assignedRatio).toBe(0)
    expect(value.unassignedRatio).toBe(0)
  })

  it('flags illegal member figures without fabricating an attribution', () => {
    const nan = familyAttribution(30, [Number.NaN, 5])
    expect(nan.consistent).toBe(false)
    expect(nan.anomaly).toBe('成员金额异常')
    expect(nan.assignedRatio).toBe(0)
    const negative = familyAttribution(30, [-5, 5])
    expect(negative.consistent).toBe(false)
    expect(negative.anomaly).toBe('成员金额异常')
  })

  it('flags an invalid month total and never reports a ratio from it', () => {
    const value = familyAttribution(Number.NaN, [5])
    expect(value.total).toBe(0)
    expect(value.consistent).toBe(false)
    expect(value.anomaly).toBe('家庭支出总额异常')
    expect(value.assignedRatio).toBe(0)
    expect(familyAttribution(-10, [5]).consistent).toBe(false)
  })

  it('treats all spending as unassigned when no member total is present', () => {
    const value = familyAttribution(30, [])
    expect(value.assignedCents).toBe(0)
    expect(value.unassigned).toBe(30)
    expect(value.unassignedRatio).toBe(1)
    expect(value.consistent).toBe(true)
  })
})
