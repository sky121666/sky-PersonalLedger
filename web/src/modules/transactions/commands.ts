import dayjs from 'dayjs'
import { currentQueryIdentity, publishLedgerChange, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { transactionApi, type CreateTransactionParams, type UpdateTransactionParams, type TransactionDetail } from '@/modules/transactions/api'
import { templateApi, type ApplyTemplateRequest, type CreateTemplateRequest } from '@/modules/transactions/templateApi'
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
