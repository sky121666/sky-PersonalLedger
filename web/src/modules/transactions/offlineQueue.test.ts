// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { memoryDraftDatabase } from '@/test/draftDatabase'
import { publishLedgerRestoration } from '@/platform/session/restoration'
import { createDraftRepository } from './drafts'
import { exactAmount, offlineQueue } from './offlineQueue'

const owner = { userId: 7, origin: location.origin, apiBase: '/api/v1', sessionGeneration: 1 }
const payload = { type: 'expense' as const, amount: 12.34, account_id: 'cash', category_id: 'food',
  transaction_date: '2026-11-01T10:00:00.000Z', remark: '早点' }
const draft = { form: { ...payload, amount: '12.34', member_id: '', paid_by_member_id: '', tag_names: [],
  to_account_id: '', images: '' }, initialForm: '', editVersion: '', originalImages: '', originalCategory: null,
  editConflict: '', files: [] }
afterEach(() => { localStorage.clear(); vi.restoreAllMocks() })

function setup() {
  const { database, records } = memoryDraftDatabase()
  const repo = createDraftRepository(7, database)
  const queue = offlineQueue(owner, database)
  async function add() {
    const saved = await repo.save(null, null, draft)
    await repo.enqueue(owner, saved.revision, payload, '')
    return (await queue.list()).pop()!
  }
  return { database, records, repo, queue, add }
}

it('atomically moves only a confirmed revision and keeps repeated purchases distinct after reload', async () => {
  const { repo, queue, database, add } = setup()
  await add()
  await add()
  const saved = await repo.save(null, null, draft)
  await expect(repo.enqueue(owner, 'stale', payload, '')).rejects.toThrow()
  expect(await repo.read(null)).toEqual(saved)
  const items = await offlineQueue({ ...owner, sessionGeneration: 4 }, database).list()
  expect(new Set(items.map(item => item.key)).size).toBe(2)
  expect(await offlineQueue({ ...owner, userId: 8 }, database).list()).toEqual([])
  expect(await queue.list()).toEqual(items)
})

it('keeps attachments and unresolved online requests out of the queue', async () => {
  const { repo, queue } = setup()
  const saved = await repo.save(null, null, { ...draft, form: { ...draft.form, images: '["file"]' } })
  await expect(repo.enqueue(owner, saved.revision, payload, '')).rejects.toThrow()
  const clean = await repo.save(null, saved.revision, draft)
  await repo.journal.stage(payload, clean.revision)
  await expect(repo.enqueue(owner, clean.revision, payload, '')).rejects.toThrow()
  expect(await queue.list()).toEqual([])
  expect(await repo.read(null)).toEqual(clean)
})

it('claims once across tabs and retries only the original unknown request by hand', async () => {
  const { queue, database, add } = setup()
  const entry = await add()
  const send = vi.fn().mockRejectedValueOnce(Error('lost')).mockResolvedValue({ ...entry.payload, id: 'ok', edit_version: 'v1' })
  await Promise.all([queue, offlineQueue(owner, database)].map(tab => tab.send(entry, () => true, send)))
  const unknown = (await queue.list())[0]!
  expect(unknown.state).toBe('unknown')
  await queue.send(unknown, () => true, send)
  expect(send).toHaveBeenCalledTimes(1)
  await queue.send(unknown, () => true, send, true)
  expect(send.mock.calls).toEqual([[entry.payload], [entry.payload]])
  expect(await queue.list()).toEqual([])
})

it('retains rejected content and stops before dispatch on session or ledger changes', async () => {
  const { queue, add } = setup()
  const entry = await add()
  const send = vi.fn().mockRejectedValue({ status: 422, message: '账户不可用' })
  await queue.send(entry, () => false, send)
  await queue.send(entry, () => true, send)
  const rejected = (await queue.list())[0]!
  expect(rejected).toMatchObject({ state: 'rejected', message: '账户不可用', payload: entry.payload })
  await queue.send(rejected, () => true, send)
  publishLedgerRestoration('/api/v1:7', { operation_id: crypto.randomUUID(), state: 'completed' })
  await queue.send(rejected, () => true, send, true)
  expect(send).toHaveBeenCalledTimes(1)
})

it('requires positive integer cents without rounding', () => {
  expect(exactAmount('0.29')).toBe(0.29)
  for (const amount of ['0', '0.001', '3.1x', '90071992547409.92']) expect(() => exactAmount(amount)).toThrow()
})

it('recovers a definite rejection for editing without overwriting another draft', async () => {
  const { repo, queue, add } = setup()
  const item = await add()
  await queue.send(item, () => true, vi.fn().mockRejectedValue({ status: 400, message: '请重新选择分类' }))
  const rejected = (await queue.list())[0]!
  const existing = await repo.save(null, null, draft)
  await expect(repo.recoverRejected(owner, rejected)).rejects.toThrow('现有')
  expect(await queue.list()).toEqual([rejected])
  await repo.remove(null, existing.revision)
  await repo.recoverRejected(owner, rejected)
  expect(await queue.list()).toEqual([])
  expect((await repo.read(null))?.form).toMatchObject({ amount: '12.34', remark: '早点', category_id: 'food' })
})

it('keeps the original transfer and requires manual review after a stale claim', async () => {
  const { repo, queue, records } = setup()
  const transfer = { type: 'transfer' as const, account_id: 'cash', to_account_id: 'bank',
    transaction_date: payload.transaction_date, amount: 0.29 }
  const saved = await repo.save(null, null, { ...draft, form: { ...draft.form, ...transfer, amount: '0.29', category_id: '' } })
  await repo.enqueue(owner, saved.revision, transfer, '')
  const item = (await queue.list())[0]!
  const claim = { ...item, state: 'sending' as const, attempt: 1, deadline: Date.now() - 1 }
  records.set(queue.prefix + item.key, claim)
  const create = vi.fn().mockResolvedValue({ ...transfer, id: 'confirmed', edit_version: 'v2' })
  await queue.send(claim, () => true, create)
  expect(create).not.toHaveBeenCalled()
  await queue.send(claim, () => true, create, true)
  expect(create).toHaveBeenCalledWith({ ...transfer, idempotency_key: item.key })
  expect(await queue.list()).toEqual([])
})

it('keeps the original key for manual review when the server returns another transaction', async () => {
  const { queue, add } = setup()
  const entry = await add()
  const create = vi.fn().mockResolvedValue({ ...entry.payload, account_id: 'foreign', id: 'another', edit_version: 'v1' })
  await queue.send(entry, () => true, create)
  const pending = (await queue.list())[0]!
  expect(pending).toMatchObject({ state: 'unknown', key: entry.key, payload: entry.payload })
  await queue.send(pending, () => true, create)
  expect(create).toHaveBeenCalledTimes(1)
})

it('treats receipt mismatches on member_id, paid_by_member_id, or tags as unknown and accepts equivalent tags', async () => {
  const basePayload = {
    ...payload,
    member_id: 'm1',
    paid_by_member_id: 'm2',
    tags: '["餐饮","报销"]',
  }
  const cases = [
    { name: 'member_id', response: { ...basePayload, member_id: 'other' } },
    { name: 'paid_by_member_id', response: { ...basePayload, paid_by_member_id: '' } },
    { name: 'tags', response: { ...basePayload, tags: '["餐饮"]' } },
  ]
  for (const item of cases) {
    const { repo, queue } = setup()
    const saved = await repo.save(null, null, draft)
    await repo.enqueue(owner, saved.revision, basePayload, '')
    const entry = (await queue.list())[0]!
    const create = vi.fn().mockResolvedValue({ ...item.response, id: `tx-${item.name}`, edit_version: 'v1' })
    await queue.send(entry, () => true, create)
    const pending = (await queue.list())[0]!
    expect(pending).toMatchObject({ state: 'unknown', key: entry.key, payload: entry.payload })
  }

  const { repo, queue } = setup()
  const saved = await repo.save(null, null, draft)
  await repo.enqueue(owner, saved.revision, { ...basePayload, tags: undefined }, '')
  const emptyTagsEntry = (await queue.list())[0]!
  await queue.send(emptyTagsEntry, () => true, vi.fn().mockResolvedValue({
    ...emptyTagsEntry.payload,
    tags: '[]',
    id: 'tx-empty-tags',
    edit_version: 'v1',
  }))
  expect(await queue.list()).toEqual([])

  const reordered = await repo.save(null, null, draft)
  await repo.enqueue(owner, reordered.revision, { ...basePayload, tags: '报销, 餐饮' }, '')
  const reorderedEntry = (await queue.list())[0]!
  await queue.send(reorderedEntry, () => true, vi.fn().mockResolvedValue({
    ...reorderedEntry.payload,
    tags: '["餐饮","报销"]',
    id: 'tx-reordered-tags',
    edit_version: 'v1',
  }))
  expect(await queue.list()).toEqual([])
})
