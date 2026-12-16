import { transactionDrilldown } from '@/modules/transactions'

export function statisticsDayDrilldown(month: string, day: string, categoryType: 'income' | 'expense' = 'expense') {
  const route = transactionDrilldown({ source: 'statistics', month, type: 'expense', day })
  // The category tab is independent of the expense peak being inspected.
  route.query.from_type = categoryType
  return route
}
