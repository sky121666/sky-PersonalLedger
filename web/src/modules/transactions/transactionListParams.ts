import type { TransactionListParams } from '@/modules/transactions/api'

export type TransactionListFilters = Omit<TransactionListParams, 'page' | 'page_size'>

export function clearTransactionFilters(filters: TransactionListFilters, fallbackType: string | undefined = 'expense'): TransactionListFilters {
  // Clearing criteria is not consent to switch financial scope. A statistics
  // query still needs its income/expense type; scope can be changed explicitly.
  return filters.scope === 'statistics'
    ? { scope: 'statistics', type: filters.type === 'income' || filters.type === 'expense' ? filters.type : fallbackType === 'income' ? 'income' : 'expense', ...(filters.with_summary ? { with_summary: true } : {}) }
    : {}
}
const textKeys = ['type', 'scope', 'start_date', 'end_date', 'keyword', 'account_id', 'category_id', 'member_id', 'tag_name'] as const
const booleanKeys = ['unassigned_member', 'uncategorized', 'with_summary', 'include_system'] as const
const amountKeys = ['min_amount', 'max_amount'] as const
const invalid = () => new Error('筛选条件无效，请检查类型、日期、金额及互斥选项。')

// Throw on ambiguous input: dropping a broken condition would broaden a query.
export function parseTransactionFilters(query: Record<string, unknown>): TransactionListFilters {
  const value: Record<string, string | number | boolean> = {}
  for (const key of [...textKeys, ...booleanKeys, ...amountKeys]) {
    const raw = query[key]
    if (raw === undefined || raw === '') continue
    if (typeof raw !== 'string') throw invalid()
    if ((booleanKeys as readonly string[]).includes(key)) {
      if (!['true', 'false', '1', '0'].includes(raw)) throw invalid()
      if (raw === 'true' || raw === '1') value[key] = true
    } else if ((amountKeys as readonly string[]).includes(key)) {
      if (!/^\d+(\.\d{1,2})?$/.test(raw) || !Number.isSafeInteger(Math.round(Number(raw) * 100))) throw invalid()
      if (Number(raw)) value[key] = Number(raw)
    } else value[key] = raw
  }
  const filters = value as TransactionListFilters
  validateTransactionFilters(filters)
  return filters
}

export function validateTransactionFilters(f: TransactionListFilters): void {
  if (f.type && !['income', 'expense', 'transfer'].includes(f.type)
    || f.scope && !['ledger', 'statistics'].includes(f.scope)
    || f.scope === 'statistics' && (!['income', 'expense'].includes(f.type || '') || f.include_system)
    || f.with_summary && f.scope !== 'statistics'
    || f.member_id && f.unassigned_member || f.category_id && f.uncategorized

    || (f.min_amount || 0) < 0 || (f.max_amount || 0) < 0
    || f.min_amount && f.max_amount && f.min_amount > f.max_amount) throw invalid()
  if (f.start_date && f.end_date && f.start_date > f.end_date) throw new Error('开始日期不能晚于结束日期。')
  for (const date of [f.start_date, f.end_date]) {
    if (!date) continue
    const parsed = new Date(`${date}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw invalid()
  }
}

export function serializeTransactionFilters(filters: TransactionListFilters): Record<string, string> {
  validateTransactionFilters(filters)
  const query: Record<string, string> = {}
  for (const key of [...textKeys, ...booleanKeys, ...amountKeys]) {
    if (filters[key]) query[key] = String(filters[key])
  }
  return query
}

export function buildTransactionListParams(page: number, pageSize: number, filters: TransactionListFilters): TransactionListParams {
  // Parse once more to keep URLs and requests under one contract.
  return { page, page_size: pageSize, ...parseTransactionFilters(serializeTransactionFilters(filters)) }
}
