import dayjs from 'dayjs'
import { currentQueryIdentity, publishLedgerChange, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { transactionApi, type CreateTransactionParams, type UpdateTransactionParams, type TransactionDetail } from '@/modules/transactions/api'
import { templateApi, type ApplyTemplateRequest, type CreateTemplateRequest } from '@/modules/transactions/templateApi'
import { batchEditable } from './batchUpdate'
import { requireTransactionOwner } from './identity'

type Impact = { transaction_date?: string; account_id?: string; to_account_id?: string | null }

function assertOwner(identity: QueryIdentity) {
  requireTransactionOwner(identity)
  const current = currentQueryIdentity()
  if (JSON.stringify(current) !== JSON.stringify(identity)) throw Error('当前用户已变化，请重新打开后确认操作')
}

function notifyTransaction(identity: QueryIdentity, ...records: Impact[]) {
  if (JSON.stringify(currentQueryIdentity()) !== JSON.stringify(identity)) return
  const months = [...new Set(records.flatMap(record => {
    const date = record.transaction_date && dayjs(record.transaction_date)
    return date && date.isValid() ? [date.format('YYYY-MM')] : []
  }))]
  const accountIds = [...new Set(records.flatMap(record => [record.account_id, record.to_account_id]).filter((id): id is string => !!id))]
  void publishLedgerChange({ kind: 'transaction', months, accountIds }, identity)
}

// A route change can unmount the submitting dialog before the request settles.
const pendingBatchDeletes = new Set<string>()

export const transactionCommands = {
  async create(identity: QueryIdentity, payload: CreateTransactionParams) {
    assertOwner(identity)
    const saved = await transactionApi.create(payload, sessionRequestOptions(identity))
    notifyTransaction(identity, payload, saved || {})
    return saved
  },
  async update(identity: QueryIdentity, id: string, payload: UpdateTransactionParams, previous: Impact) {
    assertOwner(identity)
    const saved = await transactionApi.update(id, payload, sessionRequestOptions(identity))
    notifyTransaction(identity, previous, payload, saved || {})
    return saved
  },
  async batchDelete(identity: QueryIdentity, confirmed: readonly TransactionDetail[]) {
    assertOwner(identity)
    const ids = confirmed.map(row => row.id)
    if (!ids.length || ids.length > 100 || new Set(ids).size !== ids.length
      || confirmed.some(row => !batchEditable(row) || !row.id.trim() || row.id !== row.id.trim()
        || (row.user_id !== undefined && row.user_id !== identity.userId)
        || typeof row.edit_version !== 'string' || !row.edit_version.trim())) {
      throw Error('请重新核对所选交易')
    }
    const keys = ids.map(id => JSON.stringify([identity.origin, identity.apiBase, identity.userId, id]))
    if (keys.some(key => pendingBatchDeletes.has(key))) throw Error('所选交易正在删除，请稍后核对')
    const revisions = Object.fromEntries(confirmed.map(row => [row.id, row.edit_version]))
    keys.forEach(key => pendingBatchDeletes.add(key))
    try {
      await transactionApi.batchDelete(ids, revisions, sessionRequestOptions(identity))
      assertOwner(identity)
    } finally {
      keys.forEach(key => pendingBatchDeletes.delete(key))
      notifyTransaction(identity, ...confirmed)
    }
  },
  async delete(identity: QueryIdentity, confirmed: TransactionDetail) {
    assertOwner(identity)
    await transactionApi.delete(confirmed.id, confirmed.edit_version, sessionRequestOptions(identity))
    notifyTransaction(identity, confirmed)
  },
}

export const templateCommands = {
  async create(identity: QueryIdentity, payload: CreateTemplateRequest) {
    assertOwner(identity)
    const saved = await templateApi.create(payload, sessionRequestOptions(identity))
    void publishLedgerChange({ kind: 'template' }, identity)
    return saved
  },
  async delete(identity: QueryIdentity, id: string) {
    assertOwner(identity)
    await templateApi.delete(id, sessionRequestOptions(identity))
    void publishLedgerChange({ kind: 'template' }, identity)
  },
  async apply(identity: QueryIdentity, id: string, payload: ApplyTemplateRequest) {
    assertOwner(identity)
    const saved = await templateApi.apply(id, payload, sessionRequestOptions(identity))
    notifyTransaction(identity, { transaction_date: payload.transaction_date }, saved || {})
    return saved
  },
}
