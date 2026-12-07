import { clearTransactionFilters } from './transactionListParams'
import { describe, expect, it } from 'vitest'

import { buildTransactionListParams, parseTransactionFilters, serializeTransactionFilters, type TransactionListFilters } from './transactionListParams'

describe('buildTransactionListParams', () => {
  it('uses the backend snake_case date contract', () => {
    const params = buildTransactionListParams(2, 20, {
      type: 'expense',
      start_date: '2026-07-01',
      end_date: '2026-07-31',
      keyword: '午餐',
    })

    expect(params).toEqual({
      page: 2,
      page_size: 20,
      type: 'expense',
      start_date: '2026-07-01',
      end_date: '2026-07-31',
      keyword: '午餐',
    })
    expect(params).not.toHaveProperty('startDate')
    expect(params).not.toHaveProperty('endDate')
  })

  it('omits empty filters while preserving pagination', () => {
    const legacyFilters: unknown = {
      type: '',
      start_date: '',
      end_date: '',
      keyword: '',
    }
    expect(buildTransactionListParams(1, 20, legacyFilters as TransactionListFilters)).toEqual({
      page: 1,
      page_size: 20,
    })
  })
})

// Existing account/category API filters must survive the list parameter builder.
it('preserves account and category IDs instead of broadening the result', () => {
  const filters = { account_id: 'bank-1', category_id: 'food-1', keyword: '周末' }
  expect(buildTransactionListParams(3, 20, filters)).toEqual({ page: 3, page_size: 20, ...filters })
})

it('round trips every supported condition including literal tags and cent boundaries', () => {
  const filters: TransactionListFilters = { type: 'expense', scope: 'statistics', account_id: 'archived', uncategorized: true, unassigned_member: true, tag_name: '菜%_& 有"引号', with_summary: true, min_amount: 0.01, max_amount: 999.99, start_date: '2026-10-01', end_date: '2026-10-31', keyword: ' 周末 ' }
  const query = serializeTransactionFilters(filters)
  expect(parseTransactionFilters(query)).toEqual(filters)
  expect(buildTransactionListParams(6, 20, filters)).toEqual({ page: 6, page_size: 20, ...filters })
})
it.each([
  { scope: 'other' }, { type: 'payment' }, { scope: 'statistics' },
  { scope: 'statistics', type: 'transfer' }, { with_summary: 'true' },
  { scope: 'statistics', type: 'expense', include_system: 'true' },
  { member_id: '1', unassigned_member: 'true' }, { category_id: '1', uncategorized: 'true' },
  { start_date: '2026-02-30' }, { start_date: '2026-10-31', end_date: '2026-10-01' },
  { member_id: ['1','2'] }, { tag_name: null }, { with_summary: 'maybe' },
  { min_amount: '-1' }, { max_amount: 'NaN' }, { min_amount: '20', max_amount: '10' },
])('rejects invalid query rather than silently loading everything: %j', query => {
  expect(() => parseTransactionFilters(query)).toThrow()
})
it('ignores source metadata and does not reintroduce empty filters', () => {
  expect(parseTransactionFilters({ from: 'statistics', type: '', unassigned_member: 'false' })).toEqual({})
})


it('clearing search criteria cannot silently switch a statistics view to cash ledger scope', () => {
  const legacyFilters: unknown = { scope: 'statistics', type: '' }
  expect(clearTransactionFilters({ type: 'expense', scope: 'statistics', with_summary: true, category_id: 'food', start_date: '2026-10-01' })).toEqual({ type: 'expense', scope: 'statistics', with_summary: true })
  expect(clearTransactionFilters({ type: 'income', scope: 'statistics', member_id: 'm' })).toEqual({ type: 'income', scope: 'statistics' })
  expect(clearTransactionFilters({ scope: 'ledger', tag_name: 'old', type: 'expense' })).toEqual({})
  expect(clearTransactionFilters({ scope: 'statistics', type: 'transfer', with_summary: true }, 'income')).toEqual({ scope: 'statistics', type: 'income', with_summary: true })
  expect(clearTransactionFilters(legacyFilters as TransactionListFilters)).toEqual({ scope: 'statistics', type: 'expense' })
})
