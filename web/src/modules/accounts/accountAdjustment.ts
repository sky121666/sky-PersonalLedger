import { z } from 'zod'
import { generatedRequest } from '@/platform/http/generatedRequest'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { currentQueryIdentity, publishLedgerChange, type QueryIdentity } from '@/platform/query'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { transactionDraftDatabase, ledgerStamp, type DraftDatabase } from '@/platform/storage/ledgerDatabase'
import type { Account } from './api'

const assets = new Set(['cash', 'bank_card', 'alipay', 'wechat', 'savings', 'investment', 'fund',
  'stock', 'crypto', 'prepaid', 'qq_pay', 'jd_pay', 'apple_pay', 'other'])

export function canAdjust(account: Account) {
  return !account.is_archived && assets.has(account.type) && (account.debt_tracking_mode ?? 'legacy') === 'legacy'
}

export function adjustmentCents(text: string) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!match) return null
  const cents = (Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'))) * (match[1] ? -1 : 1)
  return Number.isSafeInteger(cents) && Math.round(Math.abs(cents / 100) * 100) === Math.abs(cents)
    && (cents / 100).toFixed(2) === formatCents(cents) ? cents : null
}

export function formatCents(cents: number) {
  const digits = String(Math.abs(cents)).padStart(3, '0')
  return (cents < 0 ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2)
}

export function adjustmentDifference(expected: number, actual: string) {
  const before = adjustmentCents(String(expected))
  const after = adjustmentCents(actual)
  if (before === null || after === null) return null
  return adjustmentCents(formatCents(after - before))
}

const payloadSchema = z.strictObject({
  expected_balance: z.number(), actual_balance: z.number(),
  reason: z.string().min(1).max(500).refine(text => text === text.trim() && !text.includes('\0')),
  request_id: z.uuid(),
}).refine(value => !!adjustmentDifference(value.expected_balance, String(value.actual_balance)))

type Payload = z.infer<typeof payloadSchema>
const recordSchema = z.strictObject({
  scope: z.string(), revision: z.uuid(), deadline: z.int().nonnegative(), payload: payloadSchema.nullable(),
}).refine(row => row.payload || !row.deadline)
type Row = z.infer<typeof recordSchema>

export class AdjustmentBlocked extends Error {}

function rejected(error: unknown, retry: boolean) {
  const { status, code } = (error ?? {}) as { status?: number; code?: number }
  // A failed retry may never have reached the server's receipt lookup.
  return (status === 409 && (code === 40900 || code === 40903)) ||
    (!retry && ((status === 400 && code === 40000) || (status === 404 && code === 40401)
      || (status === 422 && code === 42200)))
}

export function adjustmentIntent(account: Account, owner: QueryIdentity, db: DraftDatabase = transactionDraftDatabase) {
  const { origin, apiBase, userId, sessionGeneration } = owner
  const id = account.id
  const balance = account.current_balance
  const legacyKey = JSON.stringify(['ledger:adjustment:v1', owner, id])
  let stamp: string | undefined
  let snapshot: Row | null | undefined
  let submitting = false
  const key = () => 'adjustment:v2:' + JSON.stringify([origin, apiBase, userId, stamp, id])
  function current() {
    const now = currentQueryIdentity()
    try {
      return !!id && id === account.id && !!userId && Number.isSafeInteger(userId) && userId > 0 &&
        now.userId === userId && now.apiBase === apiBase && now.origin === origin &&
        now.sessionGeneration === sessionGeneration && stamp !== undefined && ledgerStamp(owner) === stamp
    } catch { return false }
  }
  function check() {
    if (!current()) throw new AdjustmentBlocked('账本或会话已变化，请重新打开。')
  }
  function read(raw: unknown) {
    if (raw === undefined) return null
    const row = recordSchema.parse(raw)
    if (row.scope !== key()) throw new AdjustmentBlocked('校准记录与账户不匹配。')
    return row
  }
  function row(payload: Payload | null, deadline = 0): Row {
    return { scope: key(), revision: createIdempotencyKey(), deadline, payload }
  }
  async function pending() {
    stamp ??= ledgerStamp(owner)
    check()
    // Session-only v1 records have no restore stamp. Never carry one across a restore.
    const legacy = stamp ? null : sessionStorage.getItem(legacyKey)
    if (legacy !== null) {
      const payload = payloadSchema.parse(JSON.parse(legacy))
      snapshot = await db.change(key(), raw => {
        check()
        const stored = read(raw)
        if (stored && JSON.stringify(stored.payload) !== JSON.stringify(payload)) {
          throw new AdjustmentBlocked('本地校准记录冲突，请先核对流水。')
        }
        const value = stored ?? row(payload)
        return { value, result: value }
      })
      check()
      if (sessionStorage.getItem(legacyKey) === legacy) sessionStorage.removeItem(legacyKey)
    } else {
      snapshot = read(await db.read(key()))
    }
    check()
    return snapshot?.payload ?? null
  }

  async function submit(actual: string, reason: string, retry: Payload | null) {
    if (submitting || !canAdjust(account) || (!retry && account.current_balance !== balance)) throw new AdjustmentBlocked('请重新核对账户。')
    submitting = true
    let sent = false
    try {
      if (snapshot === undefined) await pending()
      check()
      const displayed = snapshot
      const cents = adjustmentCents(actual)
      if (cents === null) throw Error('请输入有效金额')
      const claim = await db.change(key(), raw => {
        check()
        const stored = read(raw)
        if (JSON.stringify(stored) !== JSON.stringify(displayed) ||
          JSON.stringify(stored?.payload ?? null) !== JSON.stringify(retry)) {
          throw new AdjustmentBlocked('校准记录已变化，请重新打开。')
        }
        if (stored && stored.deadline > Date.now()) {
          throw new AdjustmentBlocked('校准仍在处理中，请稍后重新打开。')
        }
        const value = row(stored?.payload ?? payloadSchema.parse({ expected_balance: balance,
          actual_balance: cents / 100, reason: reason.trim(), request_id: createIdempotencyKey() }), Date.now() + 30000)
        return { value, result: value }
      })
      check()
      try {
        if (JSON.stringify(read(await db.read(key()))) !== JSON.stringify(claim)) throw Error('校准记录已变化')
      } catch {
        throw new AdjustmentBlocked('未能核实本机记录，本次未发送。请重新打开核对。')
      }
      check()
      const data = claim.payload!
      let failure: { error: unknown } | undefined
      try {
        sent = true
        const wire = await generatedRequest<unknown>({
          url: `/accounts/${encodeURIComponent(id)}/adjustments`, method: 'POST', data,
        }, sessionRequestOptions(owner))
        const difference = adjustmentDifference(data.expected_balance, String(data.actual_balance))!
        z.object({ code: z.literal(0), data: z.object({ account_id: z.literal(id),
          balance_before: z.literal(data.expected_balance), balance_after: z.literal(data.actual_balance),
          difference: z.literal(difference / 100), log_id: z.string().trim().min(1) }) }).parse(wire)
      } catch (error) { failure = { error } }
      check()
      const keep = failure && !rejected(failure.error, !!retry)
      try {
        snapshot = await db.change(key(), raw => {
          check()
          if (JSON.stringify(read(raw)) !== JSON.stringify(claim)) {
            throw new AdjustmentBlocked('校准记录已变化，请重新打开核对。')
          }
          // Keep a revision without financial data to invalidate stale empty dialogs.
          const value = row(keep ? data : null)
          return { value, result: value }
        })
      } catch (error) {
        if (error instanceof AdjustmentBlocked) throw error
        throw new AdjustmentBlocked('本地校准记录未能更新，请稍后重新打开核对，勿重复校准。')
      }
      check()
      if (failure) throw failure.error
    } finally {
      submitting = false
      if (sent && current()) void publishLedgerChange({ kind: 'account', accountIds: [id] }, owner)
    }
  }
  async function finishReview(displayed: Payload) {
    check()
    if (submitting || !snapshot?.payload || snapshot.payload !== displayed) throw new AdjustmentBlocked('请重新核对账户。')
    const original = snapshot
    submitting = true
    try {
      snapshot = await db.change(key(), raw => {
        check()
        if (original.deadline > Date.now() || JSON.stringify(read(raw)) !== JSON.stringify(original))
          throw new AdjustmentBlocked('记录已变化或仍在处理中，请稍后重新打开。')
        const value = row(null)
        return { value, result: value }
      })
      check()
      void publishLedgerChange({ kind: 'account', accountIds: [id] }, owner)
    } finally { submitting = false }
  }
  return { pending, submit, current, finishReview, reviewedPayload: () => snapshot?.payload ?? null }
}
