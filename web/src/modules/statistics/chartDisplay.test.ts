import { mergeUncategorizedStats } from './chartDisplay'
import { describe, expect, it } from 'vitest'
import type { TrendItem } from './api'
import { calendarTrend, categoryGradient, expenseThroughDay, samePeriodCutoff } from './chartDisplay'

describe('statistics display keeps recorded amounts and calendar spacing', () => {
  it('fills a leap-year February while retaining recorded days unchanged', () => {
    const recorded: TrendItem = { date: '2024-02-10', income: 100, expense: 20, balance: 80 }
    const rows = calendarTrend([recorded], '2024-02', '2026-10-28')
    expect(rows).toHaveLength(29)
    expect(rows[9]).toBe(recorded)
    expect(rows[28]).toEqual({ date: '2024-02-29', income: 0, expense: 0, balance: 0 })
    expect(rows.reduce((sum, row) => sum + row.balance, 0)).toBe(80)
  })
  it('shows this month through today or its last recorded day, whichever is later', () => {
    expect(calendarTrend([], '2026-10', '2026-10-28')).toHaveLength(28)
    const recorded = { date: '2026-10-30', income: 0, expense: 30, balance: -30 }
    expect(calendarTrend([recorded], '2026-10', '2026-10-28')).toHaveLength(30)
    expect(calendarTrend([], '2026-09', '2026-10-28')).toHaveLength(30)
  })
})

describe('same-period expense cutoff', () => {
  it('cuts the current month at today and a past month at its full length', () => {
    expect(samePeriodCutoff('2026-12', '2026-12-13')).toBe(13)
    expect(samePeriodCutoff('2026-11', '2026-12-13')).toBe(30)
    expect(samePeriodCutoff('2024-02', '2026-12-13')).toBe(29)
  })

  it('caps the shared cutoff at the previous month length', () => {
    expect(samePeriodCutoff('2026-03', '2026-03-31', '2026-02')).toBe(28)
    expect(samePeriodCutoff('2024-03', '2024-03-31', '2024-02')).toBe(29)
    expect(samePeriodCutoff('2026-03', '2026-03-10', '2026-02')).toBe(10)
    expect(samePeriodCutoff('2026-11', '2026-12-13', '2026-10')).toBe(30)
  })

  it('sums only recorded days through the shared cutoff', () => {
    const items: TrendItem[] = [
      { date: '2026-12-05', income: 0, expense: 20, balance: -20 },
      { date: '2026-12-13', income: 0, expense: 10, balance: -10 },
      { date: '2026-12-20', income: 0, expense: 999, balance: -999 },
    ]
    expect(expenseThroughDay(items, 13)).toBe(30)
    expect(expenseThroughDay(items, 5)).toBe(20)
    expect(expenseThroughDay([], 13)).toBe(0)
  })

  it('sums integer cents and ignores foreign, malformed or non-finite rows', () => {
    const items: TrendItem[] = [
      { date: '2026-12-01', income: 0, expense: 0.1, balance: -0.1 },
      { date: '2026-12-02', income: 0, expense: 0.2, balance: -0.2 },
      { date: '2026-11-02', income: 0, expense: 999, balance: -999 },
      { date: '2026-12-ab', income: 0, expense: 999, balance: -999 },
      { date: '2026-12-03', income: 0, expense: Number.NaN, balance: 0 },
    ]
    expect(expenseThroughDay(items, 13, '2026-12')).toBe(0.3)
    expect(expenseThroughDay(items, 13)).toBe(999.3)
  })
})

describe('category ring representation', () => {
  it('merges only adjacent equal colors and leaves source rows and percentages intact', () => {
    const rows = [
      { color: '#007aff', percentage: 10 }, { color: '#007aff', percentage: 25 },
      { color: '', percentage: 15 }, { color: '#007aff', percentage: 50 },
    ]
    const before = structuredClone(rows)
    expect(categoryGradient(rows)).toBe('conic-gradient(#007aff 0% 35%, var(--ledger-text-secondary) 35% 50%, #007aff 50% 100%)')
    expect(rows).toEqual(before)
    expect(categoryGradient([])).toBe('conic-gradient(var(--ledger-line) 0% 100%)')
  })

  it.each([['#00FF00', '#FF0000'], ['#007aff', '#ff9500']])('preserves classic sectors for %s and %s despite palette hash collisions', (first, second) => {
    const rows = [{ color: first, percentage: 50 }, { color: second, percentage: 50 }]
    const before = structuredClone(rows)
    expect(categoryGradient(rows)).toBe(`conic-gradient(${first} 0% 50%, ${second} 50% 100%)`)
    expect(rows).toEqual(before)
  })
})


describe('uncategorized drilldown display', () => {
  it('combines legacy NULL and empty-id groups into the same amount the detail filter matches', () => {
    const rows = mergeUncategorizedStats([
      { category_id: '', category_name: '未分类', amount: 10.10, count: 1, percentage: 10.1, icon: '', color: '' },
      { category_id: '', category_name: '未分类', amount: 20.20, count: 2, percentage: 20.2, icon: '', color: '' },
      { category_id: 'food', category_name: '餐饮', amount: 69.70, count: 3, percentage: 69.7, icon: '', color: '' },
    ], 100)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ category_id: '', amount: 30.30, count: 3, percentage: 30.30 })
    expect(rows[1]).toMatchObject({ category_id: 'food', amount: 69.70 })
  })
})
