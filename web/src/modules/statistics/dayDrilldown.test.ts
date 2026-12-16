import { expect, it } from 'vitest'
import { transactionOrigin } from '@/modules/transactions'
import { parseTransactionFilters } from '@/modules/transactions/transactionListParams'
import { statisticsDayDrilldown } from './dayDrilldown'

it('drills into one day without a category filter and keeps the statistics return state', () => {
  const route = statisticsDayDrilldown('2026-09', '2026-09-05')
  expect(route.path).toBe('/transactions')
  expect(route.query).toMatchObject({
    type: 'expense', scope: 'statistics', with_summary: 'true',
    from: 'statistics', from_month: '2026-09', from_type: 'expense', from_day: '2026-09-05',
  })
  expect(route.query.start_date).toBe('2026-09-05')
  expect(route.query.end_date).toBe('2026-09-05')
  expect(route.query.category_id).toBeUndefined()
  expect(route.query.uncategorized).toBeUndefined()
  expect(parseTransactionFilters(route.query)).toMatchObject({
    type: 'expense', scope: 'statistics', with_summary: true,
    start_date: '2026-09-05', end_date: '2026-09-05',
  })
  expect(transactionOrigin(route.query)).toMatchObject({
    label: '返回统计', route: { path: '/statistics', query: { month: '2026-09', type: 'expense' } },
  })
})
