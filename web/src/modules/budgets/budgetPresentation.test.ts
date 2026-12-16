import { describe, expect, it } from 'vitest'
import type { BudgetMonthMetadata } from './api'
import type { Budget } from './api'
import {
  allowanceState, budgetPresentation, currentMonthProgress, dailyAvailable, formatBudgetMoney,
  getProgressColor, hasBudgetProgress, progressValue, sortCategoryBudgets, thresholdReached,
} from './budgetPresentation'

function budget(overrides: Partial<Budget> = {}): Budget {
  return {
    id: 'b', category_id: null, amount: 1000, spent: 500, remaining: 500, percentage: 50,
    alert_threshold: 80, is_active: true, scope_basis: 'recorded', latest_revision: 3, ...overrides,
  }
}

function metadata(overrides: Partial<BudgetMonthMetadata> = {}): BudgetMonthMetadata {
  return {
    contract_version: 1, month: '2026-11', current_month: '2026-11', next_month: '2026-12',
    month_timezone: 'CST', month_utc_offset_seconds: 28800, month_timezone_basis: 'server_local',
    unknown_scope_count: 0, ...overrides,
  }
}

describe('formatBudgetMoney', () => {
  it.each([
    [null, '—'], [undefined, '—'], [Number.NaN, '—'], [Number.POSITIVE_INFINITY, '—'],
    [125, '125'], [0, '0'], [0.01, '0.01'], [-0.01, '-0.01'], [1234.5, '1,234.5'],
    [0.1 + 0.2, '0.3'], [9876.54, '9,876.54'],
  ])('formats %s as %s', (value, expected) => {
    expect(formatBudgetMoney(value as number | null)).toBe(expected)
  })
})

describe('allowanceState', () => {
  it.each([
    [{ scope_basis: 'recorded' }, 'recorded'],
    [{ scope_basis: 'current_settings_trial' }, 'trial'],
    [{ scope_basis: 'unknown' }, 'unknown'],
    [{ scope_basis: 'inactive' }, 'inactive'],
    [{ scope_basis: 'recorded', is_active: false }, 'inactive'],
    [{ scope_basis: 'recorded', amount: null }, 'unknown'],
  ])('maps %j to %s', (input, expected) => {
    expect(allowanceState(budget(input as Partial<Budget>))).toBe(expected)
  })
})

describe('budgetPresentation remaining status', () => {
  it('reports a positive remaining amount from the real balance', () => {
    expect(budgetPresentation(budget({ remaining: 875 }))).toMatchObject({
      remaining: 'remaining', remainingText: '剩余 ¥875', tone: 'positive', chip: null,
    })
  })

  it('keeps a single cent in an overspent amount', () => {
    expect(budgetPresentation(budget({ remaining: -0.01 }))).toMatchObject({
      remaining: 'overspent', remainingText: '超支 ¥0.01', tone: 'negative',
    })
  })

  it('distinguishes exactly used up from overspent', () => {
    expect(budgetPresentation(budget({ remaining: 0 }))).toMatchObject({
      remaining: 'used-up', remainingText: '刚好用完', tone: 'muted',
    })
    expect(budgetPresentation(budget({ remaining: 0.004 })).remaining).toBe('used-up')
  })

  it('labels a trial allowance explicitly', () => {
    expect(budgetPresentation(budget({ scope_basis: 'current_settings_trial' }))).toMatchObject({
      allowance: 'trial', chip: '试算', hint: '按当前设置试算 · 不是该月额度记录',
    })
  })

  it('labels unknown and inactive allowances without computing progress', () => {
    expect(budgetPresentation(budget({ scope_basis: 'unknown' }))).toMatchObject({
      allowance: 'unknown', chip: '未记录', remaining: 'unavailable',
      hint: '额度未记录 · 不计算剩余和使用率', remainingText: '剩余额度 —',
    })
    expect(budgetPresentation(budget({ scope_basis: 'inactive' }))).toMatchObject({
      allowance: 'inactive', chip: '已停用', remaining: 'unavailable',
      hint: '已停用 · 仍展示实际消费',
    })
    expect(budgetPresentation(null).remainingText).toBe('剩余额度 —')
  })

  it('reports missing remaining data plainly instead of guessing a conflict', () => {
    for (const remaining of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(budgetPresentation(budget({ remaining }))).toMatchObject({
        remaining: 'unavailable', remainingText: '剩余暂不可用', chip: null, tone: 'unknown',
      })
    }
  })

  it('keeps the currency sign and status word each only once', () => {
    const view = budgetPresentation(budget())
    expect(view.amountText).toBe('¥1,000')
    expect(view.remainingText).toBe('剩余 ¥500')
    expect(view.remainingText.match(/剩余/g)).toHaveLength(1)
  })
})

describe('progress helpers', () => {
  it('only exposes a finite percentage for a known allowance', () => {
    expect(hasBudgetProgress(budget({ percentage: 12.5 }))).toBe(true)
    for (const overrides of [
      { percentage: null }, { percentage: Number.NaN }, { amount: null },
      { scope_basis: 'unknown' as const }, { is_active: false },
    ]) {
      expect(hasBudgetProgress(budget(overrides))).toBe(false)
    }
  })

  it('clamps the drawn width but keeps the real value for aria text', () => {
    expect(progressValue(-5)).toBe(0)
    expect(progressValue(137.25)).toBe(100)
    expect(progressValue(79.5)).toBe(79.5)
  })

  it('colours progress by the real balance and the user threshold, not fixed 80/100 markers', () => {
    expect(getProgressColor(budget({ remaining: 500, percentage: 79.5, alert_threshold: 80 }))).toBe('bg-(--ledger-action)')
    expect(getProgressColor(budget({ remaining: 500, percentage: 80, alert_threshold: 80 }))).toBe('bg-(--ledger-warning-text)')
    expect(getProgressColor(budget({ remaining: 500, percentage: 50, alert_threshold: 50 }))).toBe('bg-(--ledger-warning-text)')
    expect(getProgressColor(budget({ remaining: -0.01, percentage: 101, alert_threshold: 80 }))).toBe('bg-(--ledger-error-text)')
    // exactly used up is neither overspent nor near its limit
    expect(getProgressColor(budget({ remaining: 0, percentage: 100, alert_threshold: 80 }))).toBe('bg-(--ledger-action)')
    // no threshold means no near warning
    expect(getProgressColor(budget({ remaining: 500, percentage: 100, alert_threshold: undefined }))).toBe('bg-(--ledger-action)')
    expect(getProgressColor(budget({ percentage: null }))).toBe('bg-(--ledger-action)')
  })

  it('warns at the user threshold only for a still-usable budget', () => {
    expect(thresholdReached(budget({ percentage: 79.5, alert_threshold: 80 }))).toBe(false)
    expect(thresholdReached(budget({ percentage: 80, alert_threshold: 80 }))).toBe(true)
    expect(thresholdReached(budget({ percentage: 50, alert_threshold: 50 }))).toBe(true)
    expect(thresholdReached(budget({ percentage: 100, remaining: 0 }))).toBe(false)
    expect(thresholdReached(budget({ percentage: 90, remaining: null }))).toBe(false)
    expect(thresholdReached(budget({ percentage: 90, alert_threshold: 0 }))).toBe(false)
    expect(thresholdReached(budget({ percentage: 101, remaining: -0.01 }))).toBe(false)
    expect(thresholdReached(budget({ percentage: 100, alert_threshold: undefined }))).toBe(false)
    expect(thresholdReached(budget({ percentage: null }))).toBe(false)
    expect(thresholdReached(budget({ scope_basis: 'unknown' }))).toBe(false)
  })
})

describe('currentMonthProgress', () => {
  it('uses the ledger timezone and includes today in the remaining days', () => {
    expect(currentMonthProgress('2026-11', metadata(), new Date('2026-11-10T00:00:00Z'))).toEqual({
      day: 10, daysInMonth: 30, remainingDays: 21, progressPercent: 33,
    })
  })

  it('rolls the ledger day forward across the UTC offset', () => {
    expect(currentMonthProgress('2026-11', metadata(), new Date('2026-11-09T20:00:00Z'))).toMatchObject({ day: 10 })
  })

  it('handles a negative UTC offset', () => {
    const result = currentMonthProgress('2026-11', metadata({ month_utc_offset_seconds: -18000 }), new Date('2026-11-10T02:00:00Z'))
    expect(result).toMatchObject({ day: 9, daysInMonth: 30, remainingDays: 22 })
  })

  it('counts 29 days in a leap February', () => {
    expect(currentMonthProgress('2024-02', metadata({ month: '2024-02', current_month: '2024-02' }), new Date('2024-02-29T12:00:00Z'))).toMatchObject({
      day: 29, daysInMonth: 29, remainingDays: 1, progressPercent: 100,
    })
  })

  it('stays quiet for another month, missing metadata or a mismatched boundary', () => {
    expect(currentMonthProgress('2026-10', metadata(), new Date('2026-11-10T00:00:00Z'))).toBeNull()
    expect(currentMonthProgress('2026-11', undefined, new Date('2026-11-10T00:00:00Z'))).toBeNull()
    expect(currentMonthProgress('2026-10', metadata({ current_month: '2026-10' }), new Date('2026-10-31T20:00:00Z'))).toBeNull()
  })
})

describe('dailyAvailable', () => {
  it('splits a positive balance across the remaining days', () => {
    expect(dailyAvailable(100, 10)).toBe(10)
    expect(dailyAvailable(100, 3)).toBe(33.33)
  })

  it('returns null when there is nothing to spend or no day count', () => {
    for (const [remaining, days] of [[0, 10], [-1, 10], [null, 10], [100, 0], [100, null], [Number.NaN, 10]]) {
      expect(dailyAvailable(remaining as number | null, days as number | null)).toBeNull()
    }
  })
})

describe('sortCategoryBudgets', () => {
  it('puts anomalies and data-bearing budgets first, stably', () => {
    const rows = [
      budget({ id: 'quiet-1', remaining: 100, spent: 0, percentage: 10 }),
      budget({ id: 'warning', remaining: 100, spent: 90, percentage: 90 }),
      budget({ id: 'quiet-2', remaining: 100, spent: 0, percentage: 10 }),
      budget({ id: 'overspent', remaining: -0.01, spent: 100, percentage: 101 }),
      budget({ id: 'with-data', remaining: 200, spent: 20, percentage: 20 }),
    ]
    expect(sortCategoryBudgets(rows).map(row => row.id)).toEqual([
      'overspent', 'warning', 'with-data', 'quiet-1', 'quiet-2',
    ])
  })
})
