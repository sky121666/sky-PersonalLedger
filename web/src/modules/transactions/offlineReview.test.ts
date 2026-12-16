// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity } from '@/platform/query'
import { publishLedgerRestoration } from '@/platform/session/restoration'
import { transactionDraftDatabase } from '@/platform/storage/ledgerDatabase'
import { memoryDraftDatabase } from '@/test/draftDatabase'
import { transactionApi, type TransactionDetail } from './api'
import { offlineReview, reviewLimit } from './offlineReview'
import OfflineReviewDialog from './OfflineReviewDialog.vue'

const tx: TransactionDetail = {
  id: 'tx-1', user_id: 7, type: 'expense', amount: 12.34, account_id: 'cash', category_id: 'food',
  to_account_id: null, member_id: 'person', paid_by_member_id: 'other', source: 'manual',
  tags: '["private"]', images: '["receipt.jpg"]', edit_version: 'first',
  transaction_date: '2026-10-09T08:09:10+08:00', remark: '早点',
}
function setup() {
  const session = { userId: 7, accessToken: 'fixture', sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} }
  bindSessionPort(session)
  const { database, records } = memoryDraftDatabase()
  const control = new AbortController()
  const open = () => offlineReview(currentQueryIdentity(), control.signal, database)
  const read = vi.spyOn(transactionApi, 'getById').mockImplementation(async id => ({ ...tx, id }))
  const update = vi.spyOn(transactionApi, 'update').mockRejectedValue(Error('lost'))
  const store = open()
  async function edit() {
    return store.save((await store.retain([tx], () => true))!, tx.id, '0.29', '豆浆')
  }
  return { database, records, session, control, open, read, update, store, edit }
}
afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

it('only retains a bounded projection on request, protects read-only rows and clears the copy', async () => {
  const { store, records, read } = setup()
  expect(await store.load()).toBeUndefined()
  expect(records.size).toBe(0)
  read.mockResolvedValueOnce({ ...tx, id: '0', source: 'reminder' })
  const batch = (await store.retain(Array.from({ length: 25 }, (_, i) => ({ ...tx, id: String(i) })), () => true))!
  expect(batch.rows).toHaveLength(reviewLimit)
  expect(read).toHaveBeenCalledTimes(reviewLimit)
  expect(JSON.stringify([...records])).not.toMatch(/receipt|private|person|other|fixture/)
  expect(() => store.save(batch, '0', '4', 'x')).toThrow()
  for (const input of ['0', '1.234', '1e2', '35184372088832.13', '90071992547409.92']) expect(() => store.save(batch, '1', input, '')).toThrow()
  await store.clear(batch)
  expect(records.size).toBe(0)
})

it('isolates owners and restored ledgers, reopens for a verified new session but rejects the old review', async () => {
  const { store, open, session, edit, update } = setup()
  const batch = await edit()
  const checked = await store.review(batch, tx.id)
  session.userId = 8
  expect(await open().load()).toBeUndefined()
  session.userId = 7
  session.sessionGeneration++
  expect(await open().load()).toEqual(batch)
  await expect(checked.submit!()).rejects.toThrow()
  const next = open()
  publishLedgerRestoration('/api/v1:7', { operation_id: crypto.randomUUID(), state: 'completed' })
  await expect(next.load()).rejects.toThrow()
  expect(await open().load()).toBeUndefined()
  expect(update).not.toHaveBeenCalled()
})

it('does not replace bad records, mix owners or keep a late response', async () => {
  const { store, records, edit, read, control } = setup()
  read.mockResolvedValueOnce({ ...tx, user_id: 9 })
  await expect(edit()).rejects.toThrow()
  const batch = await edit()
  records.set(batch.scope, { ...batch, rows: [...batch.rows, ...batch.rows] })
  await expect(store.load()).rejects.toThrow(/损坏/)
  await expect(edit()).rejects.toThrow()
  const broken = records.get(batch.scope)
  records.set(batch.scope, { version: 2 })
  await expect(store.clearDamaged()).rejects.toThrow(/变化/)
  records.set(batch.scope, broken)
  await store.clearDamaged()
  read.mockImplementationOnce(async () => { control.abort(); return tx })
  await expect(edit()).rejects.toThrow()
  expect(records.size).toBe(0)
})

it('claims once across tabs, preserves the original revision and all other inputs, then resolves a lost response by reading', async () => {
  const { store, open, edit, update, read } = setup()
  const batch = await edit()
  const checks = await Promise.all([store, open()].map(tab => tab.review(batch, tx.id)))
  expect(update).not.toHaveBeenCalled()
  await Promise.allSettled(checks.map(c => c.submit!()))
  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith(tx.id, {
    expected_revision: 'first', amount: 0.29, remark: '豆浆', type: tx.type, account_id: tx.account_id,
    category_id: tx.category_id, member_id: tx.member_id, paid_by_member_id: tx.paid_by_member_id,
    to_account_id: null, transaction_date: tx.transaction_date, images: tx.images, tags: tx.tags,
  }, expect.objectContaining({ _sessionGeneration: 3 }))
  const unknown = (await open().load())!
  expect(() => store.save(unknown, tx.id, '1', '改')).toThrow()
  read.mockRejectedValueOnce(Error('offline'))
  await expect(store.review(unknown, tx.id)).rejects.toThrow()
  read.mockResolvedValueOnce({ ...tx, amount: 0.29, remark: '豆浆', edit_version: 'second' })
  const result = await store.review(unknown, tx.id)
  expect(result.matches).toBe(true)
  expect(result.submit).toBeUndefined()
  expect((await result.accept()).rows[0].pending).toBeUndefined()
  expect(update).toHaveBeenCalledTimes(1)
})

it.each([[400, 40000], [422, 42205]])('unlocks a rejected edit only after verifying the original server version (%s)', async (status, code) => {
  const { store, edit, read, update } = setup()
  const batch = await edit()
  update.mockRejectedValueOnce({ status, code })
  const check = await store.review(batch, tx.id)
  const { unlocked } = await check.submit!()
  expect(() => store.save(unlocked, tx.id, '7', '编辑')).toThrow()
  read.mockResolvedValueOnce({ ...tx, amount: 13, edit_version: 'different' })
  expect((await store.review(unlocked, tx.id)).resume).toBeUndefined()
  const verified = await store.review(unlocked, tx.id)
  expect(verified.submit).toBeUndefined()
  const revised = await store.save(await verified.resume!(), tx.id, '7', '编辑')
  expect(revised.rows[0].pending?.amount).toBe(7)
  expect(update).toHaveBeenCalledTimes(1)
})

it('refuses a changed online version and a stale local decision', async () => {
  const { store, edit, read, update } = setup()
  const batch = await edit()
  read.mockResolvedValueOnce({ ...tx, edit_version: 'other', amount: 19 })
  const conflict = await store.review(batch, tx.id)
  expect(conflict.submit).toBeUndefined()
  const newer = await store.save(batch, tx.id, '2', '新')
  await expect(conflict.accept()).rejects.toThrow()
  expect(await store.load()).toEqual(newer)
  expect(update).not.toHaveBeenCalled()
})

it('searches and edits locally, never writes on reconnect, and shows both values on a conflict', async () => {
  const { database, records, read, update } = setup()
  vi.spyOn(transactionDraftDatabase, 'read').mockImplementation(database.read)
  vi.spyOn(transactionDraftDatabase, 'change').mockImplementation(database.change)
  const wrapper = mount(OfflineReviewDialog, { props: { list: [tx], ready: true }, global: {
    stubs: { AppDialog: { template: '<section><slot/><slot name="footer"/></section>' } },
  } })
  async function click(label: string) {
    await wrapper.findAll('button').find(b => b.text().includes(label))!.trigger('click')
    await flushPromises()
  }
  try {
    await flushPromises()
    expect(records.size).toBe(0)
    await click('保留当前明细')
    await wrapper.get('input').setValue('不匹配')
    expect(wrapper.text()).toContain('没有匹配')
    await wrapper.get('input').setValue('早')
    await click('早点')
    await wrapper.get('input').setValue('2.34')
    await wrapper.get('textarea').setValue('早餐')
    await click('返回离线明细')
    expect(wrapper.text()).toContain('还未保存')
    await click('继续编辑')
    expect(wrapper.get('textarea').element.value).toBe('早餐')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    window.dispatchEvent(new Event('online'))
    expect(read).toHaveBeenCalledTimes(1)
    read.mockResolvedValueOnce({ ...tx, edit_version: 'changed', amount: 7 })
    await click('核对线上记录')
    expect(wrapper.text()).toContain('2.34 · 早餐')
    expect(wrapper.text()).toContain('7.00 · 早点')
    expect(wrapper.text()).not.toContain('确认提交')
    await click('采用线上')
    expect(wrapper.text()).toContain('无法撤销')
    await click('取消')
    expect(wrapper.text()).toContain('2.34 · 早餐')
    await click('采用线上')
    await click('确认放弃')
    expect(wrapper.text()).toContain('0 待核对')
    expect(update).not.toHaveBeenCalled()
  } finally { wrapper.unmount() }
})

it('does not recreate a cleared copy when an in-flight write resolves', async () => {
  const { store, open, records, edit, update } = setup()
  const batch = await edit()
  const checked = await store.review(batch, tx.id)
  update.mockImplementationOnce(async () => {
    const other = open()
    await other.clear((await other.load())!)
    return { ...tx, edit_version: 'late' }
  })
  await expect(checked.submit!()).rejects.toThrow(/变化/)
  expect(records.size).toBe(0)
})

it('requires an independent read after an acknowledged write and blocks duplicate decisions', async () => {
  const { store, edit, read, update } = setup()
  const original = await edit()
  const check = await store.review(original, tx.id)
  const changed = { ...tx, amount: 0.29, remark: '豆浆', edit_version: 'after' }
  update.mockResolvedValueOnce(changed)
  const { unlocked, acknowledged } = await check.submit!()
  expect(acknowledged).toBe('after')
  expect(unlocked.rows[0].pending).toBeDefined()
  await expect(check.submit!()).rejects.toThrow()
  read.mockResolvedValueOnce({ ...changed, type: 'income' })
  const conflict = await store.review(unlocked, tx.id)
  expect(conflict.matches).toBe(false)
  expect(conflict.submit).toBeUndefined()
  read.mockResolvedValueOnce(changed)
  const receipt = await store.review(unlocked, tx.id)
  expect(receipt.view.revision).toBe(acknowledged)
  expect(receipt.matches).toBe(true)
  expect((await receipt.accept()).rows[0].pending).toBeUndefined()
  expect(update).toHaveBeenCalledTimes(1)
})

it('ignores a response from another generation and rejects an unverified owner', async () => {
  const { session, store, open, edit, read, update } = setup()
  const batch = await edit()
  read.mockImplementationOnce(async () => { session.sessionGeneration++; return tx })
  await expect(store.review(batch, tx.id)).rejects.toThrow(/会话/)
  session.userId = 0
  expect(open).toThrow()
  expect(update).not.toHaveBeenCalled()
})
