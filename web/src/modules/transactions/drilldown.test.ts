import { describe, expect, it } from 'vitest'
import { transactionDrilldown, transactionOrigin, validAnalysisMonth } from './drilldown'
import { parseTransactionFilters, buildTransactionListParams } from './transactionListParams'

describe('read-only analysis drilldown', () => {
  it('opens all categories for home totals, including a seven-day range across years', () => {
    for (const type of ['income', 'expense'] as const) {
      const route = transactionDrilldown({ source: 'home', type, month: '2024-02' })
      expect(parseTransactionFilters(route.query)).toEqual({
        type, start_date: '2024-02-01', end_date: '2024-02-29', scope: 'statistics', with_summary: true,
      })
      expect(transactionOrigin(route.query)?.label).toBe('返回首页')
    }
    const home = { source: 'home', type: 'expense', month: '2026-01' } as const
    const range = { start: '2025-12-27', end: '2026-01-02' }
    expect(parseTransactionFilters(transactionDrilldown({ ...home, range }).query)).toEqual({
      type: 'expense', scope: 'statistics', with_summary: true, start_date: range.start, end_date: range.end,
    })
    expect(() => transactionDrilldown({ ...home, range: { ...range, start: '2026-01-03' } })).toThrow()
    expect(() => transactionDrilldown({ ...home, range: { ...range, end: '2026-01-32' } })).toThrow()
  })
  it('uses the complete leap month, the exact income category and statistics scope', () => {
    const route = transactionDrilldown({ source: 'statistics', month: '2024-02', type: 'income', categoryId: 'salary' })
    expect(parseTransactionFilters(route.query)).toEqual({ type: 'income', scope: 'statistics', start_date: '2024-02-01', end_date: '2024-02-29', category_id: 'salary', with_summary: true })
    expect(transactionOrigin(route.query)).toEqual({ label: '返回统计', route: { path: '/statistics', query: { month: '2024-02', type: 'income' } }, query: { from: 'statistics', from_month: '2024-02', from_type: 'income' } })
  })
  it('distinguishes uncategorized from all-category budgets, and preserves member scope', () => {
    expect(parseTransactionFilters(transactionDrilldown({ source: 'statistics', month: '2026-10', type: 'expense', categoryId: '' }).query)).toMatchObject({ uncategorized: true })
    expect(parseTransactionFilters(transactionDrilldown({ source: 'budgets', month: '2026-10', categoryId: null }).query)).not.toHaveProperty('uncategorized')
    expect(parseTransactionFilters(transactionDrilldown({ source: 'budgets', month: '2026-10', categoryId: 'food', memberId: 'child' }).query)).toMatchObject({ scope: 'statistics', type: 'expense', category_id: 'food', member_id: 'child', with_summary: true })
  })
  it('keeps unassigned family and uncategorized distinct from all family expenses', () => {
    expect(parseTransactionFilters(transactionDrilldown({ source: 'family', month: '2026-09', memberId: null, categoryId: '' }).query)).toMatchObject({ unassigned_member: true, uncategorized: true, end_date: '2026-09-30' })
    expect(parseTransactionFilters(transactionDrilldown({ source: 'family', month: '2026-09' }).query)).not.toHaveProperty('unassigned_member')
    const origin = transactionOrigin(transactionDrilldown({ source: 'family', month: '2026-09', memberId: 'm/&' }).query)
    expect(origin?.route).toEqual({ path: '/family', query: { month: '2026-09', member: 'm/&' } })
  })
  it('round trips exact tag names, never turns tags into statistics queries', () => {
    const route = transactionDrilldown({ source: 'tags', tagName: '周末 & 聚餐+#/100%' })
    const query = Object.fromEntries(new URLSearchParams(new URLSearchParams(route.query).toString()))
    expect(buildTransactionListParams(1, 20, parseTransactionFilters(query))).toEqual({ page: 1, page_size: 20, scope: 'ledger', tag_name: '周末 & 聚餐+#/100%' })
    expect(transactionOrigin(query)?.route).toEqual({ path: '/tags', query: {} })
  })
  it('preserves old links and rejects ambiguous or external return destinations', () => {
    expect(parseTransactionFilters({})).toEqual({})
    expect(transactionOrigin({})).toBeNull()
    for (const query of [{ from: 'https://evil.invalid' }, { from: ['statistics','family'] }, { from:'statistics', from_month:'2026-13', from_type:'expense' }, {from:'statistics',from_month:'2026-10',from_type:'transfer'}]) expect(transactionOrigin(query)).toBeNull()
    for (const month of ['2026-00','2026-13','26-01','2026-1','0000-01']) {
      expect(validAnalysisMonth(month)).toBe(false)
      expect(() => transactionDrilldown({ source:'budgets',month })).toThrow()
    }
  })
})
