import { currentQueryIdentity, type QueryIdentity } from '@/platform/query'
import { requireTransactionOwner } from './identity'
import { parseTransactionFilters, serializeTransactionFilters, type TransactionListFilters } from './transactionListParams'
import type { TransactionFilterOptions } from './useTransactionFilterOptions'

const fields = ['type', 'start_date', 'end_date', 'unassigned_member', 'uncategorized', 'include_system',
  'account_id', 'category_id', 'member_id'] as const

// Never persist free text, names, amount bounds or navigation metadata.
export function bookmarkCriteria(filters: TransactionListFilters, options: TransactionFilterOptions) {
  if (filters.scope === 'statistics') return
  const query = serializeTransactionFilters(filters)
  const safe = Object.fromEntries(Object.entries(query).filter(([key]) => fields.some(field => field === key)))
  if (!Object.keys(safe).length) return
  for (const field of ['account_id', 'category_id', 'member_id'] as const) {
    const id = safe[field]
    if (id && !options.choices[field].some(choice => choice.value === id)) return
  }
  return parseTransactionFilters(safe)
}

function storageKey(owner: QueryIdentity) {
  requireTransactionOwner(owner)
  if (!owner.origin || !owner.apiBase || JSON.stringify(currentQueryIdentity()) !== JSON.stringify(owner)) {
    throw Error('账本已变化，请重新打开')
  }
  return 'personal-ledger:transaction-filter:v1:' + JSON.stringify([owner.origin, owner.apiBase, owner.userId])
}

export function readBookmark(owner: QueryIdentity) {
  return localStorage.getItem(storageKey(owner))
}

export function previewBookmark(raw: string | null, options: TransactionFilterOptions) {
  if (raw === null) return
  try {
    const query: unknown = JSON.parse(raw)
    if (!query || typeof query !== 'object' || Array.isArray(query)) return
    const criteria = bookmarkCriteria(parseTransactionFilters({ ...query }), options)
    if (criteria && JSON.stringify(serializeTransactionFilters(criteria)) === raw) return criteria
  } catch { /* Invalid bookmarks can still be forgotten. */ }
}

export function writeBookmark(owner: QueryIdentity, previous: string | null, filters: TransactionListFilters | null, options: TransactionFilterOptions) {
  const key = storageKey(owner)
  if (localStorage.getItem(key) !== previous) throw Error('书签已变化')
  if (filters === null) {
    localStorage.removeItem(key)
    return null
  }
  const criteria = bookmarkCriteria(filters, options)
  if (!criteria) throw Error('没有可保存的条件')
  const raw = JSON.stringify(serializeTransactionFilters(criteria))
  localStorage.setItem(key, raw)
  return raw
}
