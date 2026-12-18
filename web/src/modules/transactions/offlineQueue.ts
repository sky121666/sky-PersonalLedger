import { z } from 'zod'
import type { QueryIdentity } from '@/platform/query'
import { ledgerStamp } from '@/platform/storage/ledgerDatabase'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { encodeTransactionTags, parseTransactionTags } from '@/utils/tagValues'
import type { CreateTransactionParams, TransactionDetail } from './api'
import { transactionDraftDatabase, type DraftDatabase } from './draftDatabase'
import { isTransactionWriteRejection } from './transactionWriteJournal'

export const offlineChanged = 'ledger-offline-queue-changed'

export function exactAmount(input: string) {
  const [whole, fraction = ''] = input.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  const amount = cents / 100
  if (!/^\d+(?:\.\d{1,2})?$/.test(input) || !Number.isSafeInteger(cents) || cents <= 0
    || Math.round(amount * 100) !== cents || amount.toFixed(2) !== Number(whole) + '.' + fraction.padEnd(2, '0')) {
    throw Error('请输入有效金额，最多保留两位小数')
  }
  return amount
}

export { ledgerStamp }

const id = z.string().min(1)
const entrySchema = z.strictObject({
  version: z.literal(1), userId: z.number().int().positive(), apiBase: id, origin: id, stamp: z.string(),
  key: z.uuid(), created: z.number(), attempt: z.number().int().nonnegative(),
  state: z.enum(['waiting', 'sending', 'unknown', 'rejected']), deadline: z.number(), message: z.string(),
  review: z.literal(true).optional(),
  payload: z.strictObject({
    type: z.enum(['expense', 'income', 'transfer']), amount: z.number().positive(), account_id: id,
    transaction_date: z.iso.datetime(), category_id: id.optional(), to_account_id: id.optional(),
    member_id: id.optional(), paid_by_member_id: id.optional(), remark: z.string().optional(),
    tags: z.string().optional(), idempotency_key: z.uuid(),
  }),
})
export type OfflineEntry = z.infer<typeof entrySchema>

// An HTTP success alone does not establish which write the server acknowledged.
function normalizeTags(value?: string) {
  return encodeTransactionTags(parseTransactionTags(value))
}

function matchesReceipt(saved: TransactionDetail, entry: OfflineEntry) {
  const p = entry.payload
  return !!saved?.id?.trim() && !!saved.edit_version?.trim() &&
    (saved.user_id == null || saved.user_id === entry.userId) &&
    saved.account_id === p.account_id && saved.type === p.type && saved.amount === p.amount &&
    (saved.category_id ?? '') === (p.category_id ?? '') && (saved.to_account_id ?? '') === (p.to_account_id ?? '') &&
    (saved.member_id ?? '') === (p.member_id ?? '') &&
    (saved.paid_by_member_id ?? '') === (p.paid_by_member_id ?? '') &&
    normalizeTags(saved.tags) === normalizeTags(p.tags) &&
    (saved.remark ?? '') === (p.remark ?? '') &&
    Math.floor(Date.parse(saved.transaction_date) / 1000) === Math.floor(Date.parse(p.transaction_date) / 1000)
}

export function offlineQueue(identity: QueryIdentity, database: DraftDatabase = transactionDraftDatabase) {
  const { userId, apiBase, origin } = identity
  if (!userId || !Number.isSafeInteger(userId) || userId < 0) throw Error('当前用户尚未确认')
  const prefix = encodeURIComponent(apiBase) + ':' + userId + ':offline:'
  function checked(raw: unknown): OfflineEntry {
    const parsed = entrySchema.safeParse(raw)
    if (!parsed.success) throw Error('离线记录格式不支持，已保留原记录')
    const entry = parsed.data
    const p = entry.payload
    if (entry.userId !== userId || entry.apiBase !== apiBase || entry.origin !== origin
      || p.idempotency_key !== entry.key || exactAmount(String(p.amount)) !== p.amount
      || (entry.state === 'waiting') !== (entry.attempt === 0)
      || (p.type === 'transfer' ? !p.to_account_id || p.to_account_id === p.account_id || p.category_id
        : !p.category_id || p.to_account_id)) throw Error('离线记录不匹配，已保留原记录')
    return entry
  }
  return {
    prefix, checked,
    prepare(payload: CreateTransactionParams, stamp: string) {
      const key = createIdempotencyKey()
      return checked({ version: 1, userId, apiBase, origin, stamp, key, created: Date.now(),
        state: 'waiting', attempt: 0, deadline: 0, message: '',
        payload: { ...JSON.parse(JSON.stringify(payload)), idempotency_key: key } })
    },
    async list() {
      return (await database.scan(prefix)).map(checked).sort((a, b) => a.created - b.created)
    },
    async send(entry: OfflineEntry, current: () => boolean, create: (payload: CreateTransactionParams) => Promise<TransactionDetail>, manual = false) {
      const key = prefix + entry.key
      const valid = () => current() && ledgerStamp(identity) === entry.stamp
      if (!valid()) return
      // Compare the displayed attempt inside the same IDB transaction as the
      // claim. An abandoned claim becomes manual-only, never an automatic retry.
      const claim = await database.change<OfflineEntry | null>(key, raw => {
        const stored = raw === undefined ? null : checked(raw)
        if (!stored || stored.key !== entry.key || stored.attempt !== entry.attempt || stored.state !== entry.state
          || stored.stamp !== entry.stamp || ((stored.review || stored.state !== 'waiting') && !manual)
          || stored.review !== entry.review || JSON.stringify(stored.payload) !== JSON.stringify(entry.payload)
          || (stored.state === 'sending' && stored.deadline > Date.now()) || !valid()) {
          return { value: raw, result: null }
        }
        const value: OfflineEntry = { ...stored, state: 'sending', attempt: stored.attempt + 1,
          deadline: Date.now() + 90000, message: '' }
        return { value, result: value }
      })
      if (!claim) return false
      let next: OfflineEntry | undefined
      try {
        if (valid()) {
          const saved = await create(claim.payload)
          if (!matchesReceipt(saved, claim)) throw Error('尚未确认保存结果')
        } else {
          // No dispatch occurred. Restore the exact prior state for its owner.
          next = checked(entry)
        }
      } catch (error) {
        const rejected = claim.attempt === 1 && isTransactionWriteRejection(error)
        next = { ...claim, state: rejected ? 'rejected' : 'unknown', deadline: 0,
          message: rejected ? (error as Error).message || '账本拒绝了这笔记账' : '结果未知，请核对明细后重试原请求' }
      }
      await database.change(key, raw => {
        const stored = raw === undefined ? null : checked(raw)
        const ours = stored?.key === claim.key && stored.state === 'sending' && stored.attempt === claim.attempt
        return { value: ours ? next : raw, result: undefined }
      })
      return true
    },
  }
}
