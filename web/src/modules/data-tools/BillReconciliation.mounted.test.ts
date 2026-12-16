// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { deferred } from '@/test/componentScript'
import BillReconciliation from './BillReconciliation.vue'
import { pageSize, type BillResult, type BillRow, type ReconciliationPage } from './reconciliationApi'

const preview: BillResult = {
  id: 'batch', filename: '微信.csv', format: 'wechat', status: 'validated', total_rows: pageSize + 2,
  valid_rows: pageSize + 2, duplicate_rows: 0, invalid_rows: 0, created_rows: 0, rolled_back_rows: 0,
  rows: [], rows_truncated: false, created_at: '', expires_at: '',
}
function fixture(offset: number): ReconciliationPage {
  const entry = { amount: 1.23, account: '零钱', transaction_date: '2026-11-03', remark: '商户' }
  const rows: BillRow[] = Array.from({ length: offset ? 2 : pageSize }, (_, index) => ({
    ...entry, row: offset + index + 1, type: 'expense', state: offset ? 'new' : index === 2 ? 'different' : 'review',
    matches: offset ? [] : [{ ...entry, amount: index === 2 ? 2.34 : 1.23, id: 'existing', linkable: index !== 2 }],
  }))
  return { id: 'batch', revision: 'one', offset, total: preview.total_rows, review_rows: pageSize, duplicate_rows: 0, invalid_rows: 0, new_rows: 2, rows }
}
function setup() {
  const read = vi.fn(async (_id: string, offset: number, _signal: AbortSignal) => fixture(offset))
  const submit = vi.fn<() => Promise<BillResult>>()
  const view = mount(BillReconciliation, { props: { preview, read, submit } })
  const click = async (label: string) => {
    await view.findAll('button').find(button => button.text() === label)!.trigger('click')
    await flushPromises()
  }
  return { view, read, submit, click }
}

it('preserves decisions across pages, locks the same candidate, and sends one explicit commit', async () => {
  const { view, click, submit } = setup()
  await flushPromises()
  expect(view.text()).toContain('金额不同')
  expect(view.findAll('fieldset')[2]!.find('.match input').exists()).toBe(false)
  await view.get('.match input').setValue()
  expect(view.findAll('.match input')[1]!.attributes('disabled')).toBeDefined()
  await click('下一页')
  expect(view.text()).not.toContain('核对提交明细')
  await view.findAll('input')[1]!.setValue()
  await click(`继续处理 ${pageSize - 1} 条`)
  expect((view.get('.match input').element as HTMLInputElement).checked).toBe(true)
  for (const field of view.findAll('fieldset').slice(1)) await field.get('.actions input').setValue()
  await click('核对提交明细')
  expect(view.text()).toContain(`新增 ${pageSize} · 关联 1 · 跳过 1`)
  const pending = deferred<BillResult>()
  submit.mockReturnValue(pending.promise)
  await click('确认提交')
  await click('提交中…')
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledWith('batch', { revision: 'one', decisions: [
    { row: 1, action: 'link', transaction_id: 'existing' }, { row: pageSize + 1, action: 'skip' },
    ...Array.from({ length: pageSize - 1 }, (_, i) => ({ row: i + 2, action: 'create' })),
  ] })
  pending.resolve(preview)
  await flushPromises()
  expect(view.emitted('done')).toBeUndefined()
  expect(view.text()).toContain('提交结果未确认')
  await click('重新读取批次')
  expect(view.emitted('back')).toEqual([[true]])
})

it('discards choices on a changed revision and refuses malformed pages', async () => {
  const { view, click, read, submit } = setup()
  await flushPromises()
  await view.get('.match input').setValue()
  read.mockResolvedValueOnce({ ...fixture(pageSize), revision: 'two' })
  await click('下一页')
  expect(view.text()).toContain('已变化')
  const bad = fixture(0)
  bad.rows[0]!.amount = 1.234
  read.mockResolvedValueOnce(bad)
  await click('重新核对')
  expect(view.text()).toContain('读取失败')
  await click('重新核对')
  expect(view.text()).toContain(`待处理 ${pageSize}`)
  expect(submit).not.toHaveBeenCalled()
})

it('shows upgrade guidance and cancels in-flight page reads on close', async () => {
  const { view, click, read } = setup()
  await flushPromises()
  read.mockRejectedValueOnce({ status: 404 })
  await click('下一页')
  expect(view.text()).toContain('升级服务端')
  const late = deferred<ReconciliationPage>()
  read.mockReturnValueOnce(late.promise)
  await click('重新核对')
  view.unmount()
  expect(read.mock.calls[2]![2].aborted).toBe(true)
  late.resolve(fixture(0))
  await flushPromises()
  expect(view.emitted('done')).toBeUndefined()
})

it('requires a fresh review after a commit conflict without silently creating transactions', async () => {
  const { view, click, submit, read } = setup()
  await flushPromises()
  for (const field of view.findAll('fieldset')) await field.get('.actions input').setValue()
  submit.mockRejectedValueOnce({ status: 409 })
  await click('核对提交明细')
  await click('确认提交')
  expect(view.text()).toContain('账本或批次已变化')
  expect(view.emitted('busy')).toEqual([[true], [false]])
  read.mockResolvedValueOnce({ ...fixture(0), revision: 'two' })
  await click('重新核对')
  expect(view.text()).toContain(`待处理 ${pageSize}`)
  expect(view.text()).not.toContain('确认提交')
  expect(submit).toHaveBeenCalledTimes(1)
  expect(view.emitted('done')).toBeUndefined()
})
