import { z } from 'zod'
import type { QueryIdentity } from '@/platform/query'
import { ledgerStamp, transactionDraftDatabase, type DraftDatabase } from '@/platform/storage/ledgerDatabase'
import type { CreateTransactionParams } from '@/modules/transactions'
import { cents } from './quickEntry'

const id = z.string().min(1).refine(value => value.trim() === value)
const request = z.strictObject({
  type: z.enum(['income', 'expense']), account_id: id, category_id: id,
  amount: z.number().positive().refine(value => cents(String(value)) / 100 === value),
  transaction_date: z.iso.date().refine(value => !value.startsWith('0000-')),
  remark: z.string(), idempotency_key: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
})
const record = z.strictObject({
  version: z.literal(1), owner: z.string(), revision: z.number().int().positive(),
  payload: request.nullable(), deadline: z.number().int().nonnegative(), checksum: z.number().int(),
})
export type QuickRecord = z.infer<typeof record>

// Detect accidental changes even when a damaged amount or key still passes the schema.
function checksum({ owner, revision, payload, deadline }: Omit<QuickRecord, 'checksum'>) {
  const data = JSON.stringify([owner, revision, payload, deadline])
  let hash = 0
  for (let i = 0; i < data.length; i++) hash = Math.imul(hash, 31) + data.charCodeAt(i) | 0
  return hash
}

export function quickEntryJournal(session: QueryIdentity, active: () => boolean, db: DraftDatabase = transactionDraftDatabase) {
  if (!Number.isSafeInteger(session.userId) || !session.userId || session.userId < 0) throw Error('当前用户尚未确认')
  const stamp = ledgerStamp(session)
  const owner = 'quick-entry:' + JSON.stringify([session.origin, session.apiBase, session.userId, stamp])
  function current() {
    try { return active() && ledgerStamp(session) === stamp }
    catch { return false }
  }
  function decode(raw: unknown) {
    if (!current()) throw Error('账本已切换，请重新打开。')
    if (raw === undefined) return
    const entry = record.safeParse(raw)
    if (!entry.success || entry.data.owner !== owner || entry.data.checksum !== checksum(entry.data)) {
      throw Error('本地待核对记录异常，已暂停记账。请先查账。')
    }
    return entry.data
  }
  async function read() { return decode(await db.read(owner)) }

  // Keep only a revision after clearing, so a stale tab cannot reuse an empty slot.
  async function replace(previous: QuickRecord | undefined, transaction: CreateTransactionParams | null, deadline = 0) {
    const payload = transaction && request.parse(transaction)
    const next = { version: 1 as const, owner, revision: (previous?.revision ?? 0) + 1, payload, deadline }
    const value = { ...next, checksum: checksum(next) }
    await db.change(owner, raw => {
      if (JSON.stringify(decode(raw)) !== JSON.stringify(previous)) throw Error('其他窗口已更新，请重新打开核对。')
      return { value, result: undefined }
    })
    const saved = await read()
    if (!saved || JSON.stringify(saved) !== JSON.stringify(value)) throw Error('本地记录未能核实，请重新打开。')
    return saved
  }
  return {
    read, current,
    claim(previous: QuickRecord | undefined, transaction: CreateTransactionParams) {
      if (previous?.payload && previous.payload !== transaction) throw Error('请核对原记录。')
      if (previous && previous.deadline > Date.now()) throw Error('另一窗口正在记账，请稍后核对。')
      return replace(previous, transaction, Date.now() + 60_000)
    },
    release: (entry: QuickRecord) => replace(entry, entry.payload),
    clear(entry: QuickRecord, claimed = false) {
      if (!claimed && entry.deadline > Date.now()) throw Error('请稍后核对。')
      return replace(entry, null)
    },
  }
}
