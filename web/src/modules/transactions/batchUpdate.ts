import { generatedRequest } from '@/platform/http/generatedRequest'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { currentQueryIdentity, publishLedgerChange, type QueryIdentity } from '@/platform/query'
import { isManagedTransaction } from '@/utils/managedTransaction'
import { transactionApi, type Transaction, type TransactionDetail } from './api'
import { requireTransactionOwner } from './identity'

export function batchEditable(row: Transaction) {
  return !!row.id && (row.type === 'expense' || row.type === 'income')
    && !isManagedTransaction(row) && ['manual', 'import', 'template'].includes(row.source)
    && row.recurring_id == null && row.to_account_id == null && !row.principal_amount && !row.interest_amount
    && !(row.account && 'debt_tracking_mode' in row.account && row.account.debt_tracking_mode === 'managed')
    && !row.remark?.trimStart().startsWith('期初余额:')
}

function checkOwner(owner: QueryIdentity) {
  requireTransactionOwner(owner)
  if (JSON.stringify(currentQueryIdentity()) !== JSON.stringify(owner)) throw Error('账本已切换')
}

export async function readBatch(owner: QueryIdentity, ids: string[], signal: AbortSignal) {
  if (!ids.length || ids.length > 100 || new Set(ids).size !== ids.length) throw Error('请选择 1 至 100 笔不同的交易')
  const rows: TransactionDetail[] = []
  for (let i = 0; i < ids.length; i += 5) {
    checkOwner(owner)
    rows.push(...await Promise.all(ids.slice(i, i + 5).map(async id => {
      const row = await transactionApi.getById(id, sessionRequestOptions(owner, signal))
      if (row.id !== id || !batchEditable(row) || !row.edit_version?.trim()) throw Error('所选交易已变化或缺少版本，请重新选择普通收支。')
      return row
    })))
  }
  checkOwner(owner)
  return rows
}

export type BatchChange = { category_id: string } | { account_id: string } | { tags: string[] }

export async function updateBatch(owner: QueryIdentity, rows: TransactionDetail[], change: BatchChange) {
  checkOwner(owner)
  const items = rows.map(row => ({ id: row.id, expected_revision: row.edit_version }))
  if (!rows.length || rows.length > 100 || new Set(items.map(item => item.id)).size !== rows.length
    || rows.some(row => !batchEditable(row) || !row.edit_version?.trim())
    || Object.keys(change).length !== 1 || ('category_id' in change && rows.some(row => row.type !== rows[0]?.type))) {
    throw Error('请重新核对所选交易')
  }
  try {
    const response = await generatedRequest<{ data: { updated: number } }>({
      url: '/transactions/batch-update', method: 'POST', data: { items, ...change },
    }, sessionRequestOptions(owner))
    checkOwner(owner)
    const updated = response.data?.updated
    if (!Number.isInteger(updated) || updated < 0 || updated > rows.length) throw Error('修改结果待核对')
    return updated
  } finally {
    void publishLedgerChange({ kind: 'transaction' }, owner)
  }
}

export function originalTags(row: Transaction) {
  try {
    const names: unknown = JSON.parse(row.tags || '[]')
    return Array.isArray(names) ? names.map(String) : []
  } catch {
    return []
  }
}

export function willChange(row: Transaction, change: BatchChange) {
  if ('account_id' in change) return row.account_id !== change.account_id
  if ('category_id' in change) return row.category_id !== change.category_id
  const names = new Set(originalTags(row))
  return names.size !== change.tags.length || change.tags.some(name => !names.has(name))
}
