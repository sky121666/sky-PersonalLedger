import { z } from 'zod'
import { generatedRequest } from '@/platform/http/generatedRequest'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { currentQueryIdentity, publishLedgerChange, type QueryIdentity } from '@/platform/query'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { transactionDraftDatabase } from './draftDatabase'
import { recurringFingerprint } from './recurringFingerprint'
import { isTransactionWriteRejection } from './transactionWriteJournal'
import { requireTransactionOwner } from './identity'

export const frequencies = { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' }
export const actions = { confirm: '确认入账', skip: '跳过本期', pause: '暂停', resume: '恢复' }
export type Action = keyof typeof actions

export function recurringAmount(text: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!match) return null
  const cents = BigInt(match[1]! + (match[2] ?? '').padEnd(2, '0'))
  const value = Number(text)
  if (cents <= 0n || cents > BigInt(Number.MAX_SAFE_INTEGER) || Math.round(value * 100) !== Number(cents)) return null
  const fixed = value.toFixed(2)
  return BigInt(fixed.replace('.', '')) === cents && Number(fixed) === value ? value : null
}

const nonempty = z.string().trim().min(1)
const date = z.iso.date().refine(value => !value.startsWith('0000-'))
const rule = z.object({
  id: nonempty, name: nonempty, type: z.enum(['expense', 'income']),
  account_id: nonempty, category_id: z.string().nullish(),
  amount: z.number().refine(n => recurringAmount(String(n)) !== null),
  remark: z.string().optional(), frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  start_date: date, next_date: date, revision: nonempty,
  due: z.boolean(), is_active: z.boolean(),
})
export type Rule = z.infer<typeof rule>
export type Draft = Pick<Rule, 'name' | 'type' | 'account_id' | 'amount' | 'remark' | 'category_id' | 'frequency' | 'start_date'>
export const schedule = z.object({ today: date, list: z.array(rule) }).refine(({ list, today }) =>
  new Set(list.map(r => r.id)).size === list.length && list.every(r => r.next_date >= r.start_date &&
    (!r.due || (r.is_active && r.next_date <= today))))

export function current(owner: QueryIdentity) {
  return JSON.stringify(currentQueryIdentity()) === JSON.stringify(owner)
}

async function request(owner: QueryIdentity, url: string, data?: object) {
  requireTransactionOwner(owner)
  if (!current(owner)) throw Error('账本已切换')
  const result = await generatedRequest<{ data: unknown }>({ url, method: data ? 'POST' : 'GET', data }, sessionRequestOptions(owner))
  if (!current(owner)) throw Error('账本已切换')
  return result.data
}

export class RecurringStorageError extends Error {}

export const recurring = {
  async list(owner: QueryIdentity) {
    const result = schedule.parse(await request(owner, '/recurring'))
    result.list.sort((a, b) => Number(b.due) - Number(a.due) || Number(b.is_active) - Number(a.is_active) || a.next_date.localeCompare(b.next_date))
    return result
  },
  async create(owner: QueryIdentity, input: Draft, active = () => true) {
    requireTransactionOwner(owner)
    const check = () => {
      if (!current(owner) || !active()) throw Error('账本已切换')
    }
    check()
    const draft = { ...input, name: input.name.trim(), remark: input.remark?.trim() ?? '', category_id: input.category_id || undefined }
    const key = 'recurring:v1:' + recurringFingerprint(JSON.stringify([
      owner.origin, owner.apiBase, owner.userId, draft.name, draft.type, draft.account_id,
      draft.category_id, draft.amount, draft.remark, draft.frequency, draft.start_date,
    ]))
    let request_id: string
    try {
      request_id = await transactionDraftDatabase.change(key, previous => {
        check()
        const id = previous === undefined ? createIdempotencyKey() : z.uuidv4().parse(previous)
        return { value: id, result: id }
      })
    } catch {
      throw new RecurringStorageError('无法保存重试记录，尚未发送，请检查浏览器存储权限')
    }
    check()
    const clear = () => transactionDraftDatabase.change(key, previous => {
      if (!current(owner)) throw Error('账本已切换')
      return { value: previous === request_id ? undefined : previous, result: undefined }
    })
    let saved: Rule
    try {
      saved = rule.parse(await request(owner, '/recurring', { ...draft, request_id }))
      if (saved.account_id !== draft.account_id || saved.amount !== draft.amount || saved.type !== draft.type ||
        saved.start_date !== draft.start_date || saved.frequency !== draft.frequency || saved.name !== draft.name ||
        (saved.remark ?? '') !== draft.remark || (saved.category_id || '') !== (draft.category_id || '')) throw Error('请核对账单')
    } catch (error) {
      if (current(owner) && isTransactionWriteRejection(error)) await clear()
      throw error
    }
    await clear()
    check()
    return saved
  },
  async act(owner: QueryIdentity, item: Rule, action: Action) {
    const advance = action === 'confirm' || action === 'skip'
    if (item.is_active === (action === 'resume') || (advance && !item.due)) throw Error('请刷新账单')
    try {
      const result = rule.parse(await request(owner, `/recurring/${encodeURIComponent(item.id)}/act`,
        { action, expected_revision: item.revision }))
      if (result.id !== item.id || result.revision === item.revision || (!advance && result.is_active !== (action !== 'pause')) ||
        (advance && result.next_date <= item.next_date)) throw Error('请核对账单')
      return result
    } finally {
      // A lost response may still have committed the transaction.
      if (action === 'confirm' && current(owner)) void publishLedgerChange({
        kind: 'transaction', months: [item.next_date.slice(0, 7)], accountIds: [item.account_id],
      }, owner)
    }
  },
}
