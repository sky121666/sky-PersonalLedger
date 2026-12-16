import { createIdempotencyKey } from '@/utils/formSubmission'
import { z } from 'zod'
import { currentQueryIdentity, publishLedgerChange, type QueryIdentity } from '@/platform/query'
import { sameQueryIdentity } from '@/platform/query/keys'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { transactionDraftDatabase, ledgerStamp, type DraftDatabase } from '@/platform/storage/ledgerDatabase'
import { transactionApi, type Transaction, type TransactionDetail } from './api'
import { batchEditable } from './batchUpdate'
import { exactAmount } from './offlineQueue'
import { requireTransactionOwner } from './identity'

export const reviewLimit = 20
const id = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const amount = z.number().positive().refine(value => {
  try { return exactAmount(String(value)) === value } catch { return false }
})
const edit = z.strictObject({
  amount, remark: z.string().refine(value => !value.trimStart().startsWith('期初余额:')),
  // Zero means unsent. A past deadline still requires a new online review.
  lockedUntil: z.number().int().nonnegative(),
  declined: z.enum(['attachment', 'validation']).optional(),
})
const row = z.strictObject({
  id, type: z.enum(['income', 'expense', 'transfer']), amount, remark: z.string(),
  date: z.iso.datetime({ offset: true }), category: z.string(), account: z.string(),
  revision: z.string().regex(/\S/), editable: z.boolean(), pending: edit.optional(),
}).refine(r => (!r.editable || r.type !== 'transfer') && (!r.pending || (r.editable &&
  (r.amount !== r.pending.amount || r.remark !== r.pending.remark))))
const schema = z.strictObject({
  scope: z.string(), token: z.uuid(), saved: z.number().int().positive(),
  rows: z.array(row).min(1).max(reviewLimit).refine(rows => new Set(rows.map(r => r.id)).size === rows.length),
})
export type ReviewBatch = z.infer<typeof schema>
export type ReviewRow = z.infer<typeof row>
export class ReviewError extends Error {}
export class DamagedReview extends ReviewError {}

function project(detail: TransactionDetail) {
  return row.parse({
    id: detail.id, type: detail.type, amount: detail.amount, remark: detail.remark,
    date: detail.transaction_date, category: detail.category?.name ?? '', account: detail.account?.name ?? '',
    revision: detail.edit_version, editable: batchEditable(detail) && !detail.spending_policy_version,
  })
}

export function offlineReview(identity: QueryIdentity, signal: AbortSignal, db: DraftDatabase = transactionDraftDatabase) {
  const owner = { ...requireTransactionOwner(identity) }
  const stamp = ledgerStamp(owner)
  const key = 'offlineReview:v1:' + JSON.stringify([owner.origin, owner.apiBase, owner.userId, stamp])

  function check() {
    if (signal.aborted || !sameQueryIdentity(owner, currentQueryIdentity()) || ledgerStamp(owner) !== stamp)
      throw new ReviewError('账本或会话已变化，请重新打开。')
  }
  let damaged: string | undefined
  function decode(raw: unknown) {
    if (raw === undefined) return undefined
    const parsed = schema.safeParse(raw)
    if (!parsed.success || parsed.data.scope !== key) throw new DamagedReview('本机副本损坏或版本不支持，已停止使用。')
    return parsed.data
  }
  async function load() {
    check()
    const raw = await db.read(key)
    check()
    try { return decode(raw) } catch (error) {
      if (error instanceof DamagedReview) damaged = JSON.stringify(raw)
      throw error
    }
  }
  async function commit(before: ReviewBatch | undefined, rows?: ReviewRow[], current = () => true) {
    check()
    const result = await db.change(key, raw => {
      check()
      if (!current() || JSON.stringify(decode(raw)) !== JSON.stringify(before))
        throw new ReviewError('本机副本已变化，请关闭后重新打开。')
      const value = rows && schema.parse({ scope: key, token: createIdempotencyKey(), saved: before?.saved ?? Date.now(), rows })
      return { value, result: value }
    })
    check()
    return result
  }
  async function clearDamaged() {
    check()
    await db.change(key, raw => {
      check()
      try { decode(raw) } catch (error) {
        if (error instanceof DamagedReview) {
          if (damaged === undefined || JSON.stringify(raw) !== damaged) throw new ReviewError('本机副本已变化，请关闭后重新打开。')
          return { value: undefined, result: undefined }
        }
        throw error
      }
      throw new ReviewError('本机副本已变化，请重新打开。')
    })
    check()
  }
  async function read(txId: string) {
    check()
    const detail = await transactionApi.getById(id.parse(txId), sessionRequestOptions(owner, signal))
    check()
    if (detail.id !== txId || detail.user_id !== owner.userId) throw new ReviewError('交易归属不符，已停止核对。')
    return { detail, view: project(detail) }
  }
  async function retain(list: Transaction[], current: () => boolean) {
    const selected = list.slice(0, reviewLimit)
    if (!selected.length || selected.some(t => t.user_id !== owner.userId) || !current())
      throw new ReviewError('请先重新加载明细。')
    const rows: ReviewRow[] = []
    for (let i = 0; i < selected.length; i += 4) {
      rows.push(...await Promise.all(selected.slice(i, i + 4).map(async t => {
        const { view, detail } = await read(t.id)
        if (t.type !== view.type || t.amount !== view.amount || t.remark !== view.remark ||
            t.transaction_date !== view.date || t.account_id !== detail.account_id || t.category_id !== detail.category_id)
          throw new ReviewError('流水已变化，请刷新明细后重试。')
        return view
      })))
    }
    return commit(undefined, rows, current)
  }
  function find(batch: ReviewBatch, txId: string) {
    const item = batch.rows.find(r => r.id === txId)
    if (!item?.editable || (item.pending?.lockedUntil ?? 0) > Date.now())
      throw new ReviewError('该笔只读或正在提交，请稍后核对。')
    return item
  }
  async function replace(batch: ReviewBatch, updated: ReviewRow) {
    return (await commit(batch, batch.rows.map(r => r.id === updated.id ? updated : r)))!
  }
  function save(batch: ReviewBatch, txId: string, input: string, remark: string) {
    const item = find(batch, txId)
    if (item.pending?.lockedUntil) throw new ReviewError('上次结果待确认，请先核对线上记录。')
    let value: number
    try { value = exactAmount(input.trim()) } catch { throw new ReviewError('请输入正数，最多两位小数。') }
    if (remark.trimStart().startsWith('期初余额:')) throw new ReviewError('请勿使用期初余额标记。')
    const pending = value === item.amount && remark === item.remark ? undefined : { amount: value, remark, lockedUntil: 0 }
    return replace(batch, { ...item, pending })
  }

  async function ensureCurrent(batch: ReviewBatch) {
    if (JSON.stringify(await load()) !== JSON.stringify(batch)) throw new ReviewError('本机副本已变化，请重新打开。')
  }

  // A review grants one submission for this exact local snapshot. The full
  // detail (including attachment references) never goes into IndexedDB.
  async function review(batch: ReviewBatch, txId: string) {
    const item = find(batch, txId)
    const pending = item.pending
    if (!pending) throw new ReviewError('没有待核对的修改。')
    await ensureCurrent(batch)
    const { detail, view } = await read(txId)
    await ensureCurrent(batch)
    const matches = view.editable && view.revision !== item.revision && view.type === item.type &&
      view.date === item.date && view.amount === pending.amount && view.remark === pending.remark
    const unchanged = view.editable && item.revision === view.revision && item.type === view.type &&
      item.date === view.date && item.amount === view.amount && item.remark === view.remark
    const accept = () => replace(batch, view)
    // Reopen an explicitly rejected draft only after a fresh read of the
    // same server version. A timeout still requires a deliberate decision.
    const resume = unchanged && pending.declined ? () => replace(batch, {
      ...item, pending: { amount: pending.amount, remark: pending.remark, lockedUntil: 0 },
    }) : undefined
    const submit = async () => {
      if (!unchanged || !batchEditable(detail) || !detail.account_id || detail.category_id === undefined ||
          detail.to_account_id !== null || typeof detail.images !== 'string' || typeof detail.tags !== 'string')
        throw new ReviewError('无法完整核对原交易，请重新加载。')
      // Claim before sending. Closing the tab or losing the response leaves
      // a durable, review-only pending edit. No reconnect or timer retries.
      const claimed = await replace(batch, { ...item, pending: { ...pending, lockedUntil: Date.now() + 90000 } })
      check()
      let acknowledged: string | undefined
      let declined: 'attachment' | 'validation' | undefined
      try {
        const saved = await transactionApi.update(txId, {
          expected_revision: item.revision, amount: pending.amount, remark: pending.remark,
          type: detail.type, transaction_date: detail.transaction_date, account_id: detail.account_id,
          category_id: detail.category_id, to_account_id: detail.to_account_id,
          member_id: detail.member_id, paid_by_member_id: detail.paid_by_member_id,
          images: detail.images, tags: detail.tags,
        }, sessionRequestOptions(owner, signal))
        if (saved.id === txId && saved.user_id === owner.userId && saved.type === detail.type &&
            saved.amount === pending.amount && saved.remark === pending.remark &&
            saved.transaction_date === detail.transaction_date && saved.account_id === detail.account_id &&
            saved.category_id === detail.category_id && saved.to_account_id === detail.to_account_id &&
            saved.member_id === detail.member_id && saved.paid_by_member_id === detail.paid_by_member_id &&
            saved.tags === detail.tags && saved.images === detail.images) acknowledged = saved.edit_version
      } catch (error) {
        const { status, code } = (error ?? {}) as { status?: number; code?: number }
        if (status === 400 && code === 40000) declined = 'validation'
        if (status === 422 && code === 42205) declined = 'attachment'
      } finally {
        void publishLedgerChange({ kind: 'transaction' }, owner)
      }
      check()
      const unlocked = await replace(claimed, { ...item, pending: { ...pending, declined, lockedUntil: Date.now() } })
      return { unlocked, acknowledged }
    }
    return { view, matches, accept, resume, submit: unchanged && !resume ? submit : undefined }
  }
  return { load, retain, save, review, clear: (batch: ReviewBatch) => commit(batch), clearDamaged }
}
