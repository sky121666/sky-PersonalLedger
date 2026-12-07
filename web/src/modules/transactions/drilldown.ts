import { serializeTransactionFilters, type TransactionListFilters } from './transactionListParams'

type Drilldown =
  | { source: 'statistics'; month: string; type: 'income' | 'expense'; categoryId: string }
  | { source: 'budgets'; month: string; categoryId?: string | null; memberId?: string | null }
  | { source: 'family'; month: string; memberId?: string | null; categoryId?: string | null }
  | { source: 'tags'; tagName: string }

export function validAnalysisMonth(value: unknown): value is string {
  return typeof value === 'string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

// Only navigation metadata lives here. API filters continue to use the shared
// transaction contract; return routes cannot contain arbitrary URLs.
export function transactionDrilldown(input: Drilldown) {
  const origin: Record<string, string> = { from: input.source }
  let filters: TransactionListFilters
  if (input.source === 'tags') {
    filters = { scope: 'ledger', tag_name: input.tagName }
  } else {
    if (!validAnalysisMonth(input.month)) throw new Error('请选择有效月份')
    const [year, month] = input.month.split('-').map(Number) as [number, number]
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    filters = { type: input.source === 'statistics' ? input.type : 'expense', scope: 'statistics', with_summary: true, start_date: `${input.month}-01`, end_date: `${input.month}-${days}` }
    origin.from_month = input.month
    if (input.categoryId) filters.category_id = input.categoryId
    else if (input.source === 'statistics' || input.source === 'family' && input.categoryId !== undefined) filters.uncategorized = true
    if (input.source !== 'statistics' && input.memberId) filters.member_id = input.memberId
    if (input.source === 'family') {
      if (input.memberId === null) filters.unassigned_member = true
      if (input.memberId) origin.from_member = input.memberId
    }
    if (input.source === 'statistics') origin.from_type = input.type
  }
  return { path: '/transactions', query: { ...serializeTransactionFilters(filters), ...origin } }
}

export function transactionOrigin(query: Record<string, unknown>) {
  const from = query.from
  if (from !== 'statistics' && from !== 'budgets' && from !== 'family' && from !== 'tags') return null
  const metadata: Record<string, string> = { from }
  const returnQuery: Record<string, string> = {}
  if (from !== 'tags') {
    if (!validAnalysisMonth(query.from_month)) return null
    metadata.from_month = returnQuery.month = query.from_month
  }
  if (from === 'statistics') {
    if (query.from_type !== 'income' && query.from_type !== 'expense') return null
    metadata.from_type = returnQuery.type = query.from_type
  }
  if (from === 'family' && query.from_member !== undefined) {
    if (typeof query.from_member !== 'string' || !query.from_member) return null
    metadata.from_member = returnQuery.member = query.from_member
  }
  const labels = { statistics: '返回统计', budgets: '返回预算', family: '返回家庭', tags: '返回标签' }
  return { label: labels[from], route: { path: `/${from}`, query: returnQuery }, query: metadata }
}
