// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity, ledgerQueryClient } from '@/platform/query'
import { accountApi } from '@/modules/accounts'
import { categoryApi, tagApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import TransactionsPage from './TransactionsPage.vue'
import { transactionApi, type TransactionDetail } from './api'
import { transactionCommands } from './commands'
import { previewBookmark, readBookmark, writeBookmark } from './filterBookmark'

const row: TransactionDetail = {
  id: 'a', type: 'expense', amount: 12.34, account_id: 'cash', category_id: null, to_account_id: null,
  transaction_date: '2026-12-04T10:00:00', remark: '午餐', source: 'manual', tags: '[]', images: '["receipt"]', edit_version: 'a1',
}
const user = ref<number | null>(7)
const generation = ref(1)
const options = { choices: { account_id: [], category_id: [], member_id: [], tag_name: [] }, loading: false, error: '' }
let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  ledgerQueryClient.clear()
  vi.unstubAllGlobals()
  localStorage.clear()
  vi.restoreAllMocks()
})
function session() {
  user.value = 7
  generation.value = 1
  bindSessionPort({ get userId() { return user.value }, get sessionGeneration() { return generation.value },
    accessToken: null, refresh: async () => false, clearSession() {}, onExpired() {} })
}
async function render(path = '/transactions') {
  session()
  vi.spyOn(transactionApi, 'getList').mockResolvedValue({ list: [row, { ...row, id: 'b' }], total: 2, page: 1, page_size: 20 })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([])
  vi.spyOn(tagApi, 'list').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/transactions', component: TransactionsPage }] })
  await router.push(path)
  const wrapper = mount(TransactionsPage, { global: {
    plugins: [router, [VueQueryPlugin, { queryClient: ledgerQueryClient }]],
    stubs: {
      FinancePage: { template: '<main><slot name="actions" /><slot /></main>' },
      AppDialog: { template: '<section class="dialog"><slot /><slot name="footer" /></section>' },
      DynamicIcon: true, TransactionDialog: true, ActionMenu: true,
    },
  } })
  dispose = () => wrapper.unmount()
  await flushPromises()
  async function click(label: string) {
    await wrapper.findAll('button').find(button => button.text() === label || button.attributes('aria-label') === label)!.trigger('click')
    await flushPromises()
  }
  async function select() {
    await click('多选')
    for (const check of wrapper.findAll('.batch-check input')) await check.setValue(true)
    await click('批量删除')
  }
  return { wrapper, router, click, select }
}

it('requires a new counted review after conflict and submits only the displayed revisions', async () => {
  const { wrapper, click, select } = await render()
  let version = 1
  vi.spyOn(transactionApi, 'getById').mockImplementation(async id => ({ ...row, id, amount: version, edit_version: id + version }))
  const send = vi.spyOn(transactionApi, 'batchDelete').mockRejectedValueOnce({ code: 40914 }).mockResolvedValue(undefined)
  await select()
  expect(wrapper.get('.dialog').text()).toContain('将删除 2 笔')
  expect(wrapper.get('.dialog').text()).toContain('附件 1 个')
  expect(send).not.toHaveBeenCalled()
  version++
  await click('确认删除 2 笔')
  expect(send).toHaveBeenCalledExactlyOnceWith(['a', 'b'], { a: 'a1', b: 'b1' }, expect.objectContaining({ _sessionGeneration: 1 }))
  expect(wrapper.text()).toContain('整批未删除')
  expect(wrapper.text()).not.toContain('确认删除 2 笔')
  expect(wrapper.findAll('.batch-check input:checked')).toHaveLength(2)
  await click('刷新并重新核对')
  expect(wrapper.get('.dialog').text()).toContain('2.00')
  expect(send).toHaveBeenCalledTimes(1)
  await click('确认删除 2 笔')
  expect(send).toHaveBeenLastCalledWith(['a', 'b'], { a: 'a2', b: 'b2' }, expect.anything())
  expect(wrapper.text()).toContain('多选')
})

it('blocks incomplete reads, stale owners, duplicate IDs and missing revisions', async () => {
  const { wrapper, select } = await render()
  const send = vi.spyOn(transactionApi, 'batchDelete').mockResolvedValue(undefined)
  vi.spyOn(transactionApi, 'getById').mockResolvedValue(row)
  await select()
  expect(wrapper.get('.dialog').text()).toContain('无法核对')
  const owner = currentQueryIdentity()
  for (const rows of [[], [row, row], [{ ...row, user_id: 8 }], [{ ...row, edit_version: ' ' }], [{ ...row, source: 'system' }]]) {
    await expect(transactionCommands.batchDelete(owner, rows)).rejects.toThrow()
  }
  generation.value++
  await expect(transactionCommands.batchDelete(owner, [row])).rejects.toThrow()
  expect(wrapper.find('.dialog').exists()).toBe(false)
  expect(send).not.toHaveBeenCalled()
})

it('ignores a late read after cancel and suppresses duplicate submits and late success after a switch', async () => {
  const { wrapper, click, select } = await render()
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  const read = vi.spyOn(transactionApi, 'getById').mockImplementation(async id => { await pending; return { ...row, id } })
  const send = vi.spyOn(transactionApi, 'batchDelete').mockReturnValue(pending)
  await select()
  await wrapper.get('.dialog button').trigger('click')
  read.mockImplementation(async id => ({ ...row, id }))
  await click('批量删除')
  const confirm = wrapper.findAll('.dialog button')[1]!
  await Promise.all([confirm.trigger('click'), confirm.trigger('click')])
  expect(send).toHaveBeenCalledTimes(1)
  user.value = 9
  await flushPromises()
  finish()
  await flushPromises()
  expect(wrapper.find('.dialog').exists()).toBe(false)
  expect(wrapper.find('.batch-check').exists()).toBe(false)
})

it('previews one safe combination, never auto-applies, restores manually and leaves drilldowns alone', async () => {
  const { wrapper, click, router } = await render('/transactions?type=expense&start_date=2026-01-01&keyword=private&tag_name=secret&min_amount=99')
  await click('筛选书签')
  expect(wrapper.get('.dialog').text()).toContain('支出 · 2026-01-01')
  await click('保存筛选')
  expect(JSON.parse(readBookmark(currentQueryIdentity())!)).toEqual({ type: 'expense', start_date: '2026-01-01' })
  await click('关闭')
  await router.push('/transactions?from=tags&tag_name=other')
  expect(wrapper.find('[aria-label="筛选书签"]').exists()).toBe(false)
  await router.push('/transactions')
  await click('筛选书签')
  expect(router.currentRoute.value.query).toEqual({})
  await click('恢复筛选')
  expect(router.currentRoute.value.query).toEqual({ type: 'expense', start_date: '2026-01-01' })
  await click('筛选书签')
  await click('忘记书签')
  expect(readBookmark(currentQueryIdentity())).toBeNull()
  expect(router.currentRoute.value.query.type).toBe('expense')
})

it('isolates verified owners, rejects corrupt bookmarks, concurrent overwrites and stale sessions', () => {
  session()
  const owner = currentQueryIdentity()
  const raw = writeBookmark(owner, null, { type: 'income', uncategorized: true }, options)
  expect(() => writeBookmark(owner, null, null, options)).toThrow()
  for (const value of ['{', '{"keyword":"private","type":"income"}', '{"account_id":"unknown"}', '{"type":"bad"}']) {
    expect(previewBookmark(value, options)).toBeUndefined()
  }
  user.value = 8
  expect(readBookmark(currentQueryIdentity())).toBeNull()
  expect(() => readBookmark(owner)).toThrow()
  user.value = null
  expect(() => readBookmark(currentQueryIdentity())).toThrow()
  user.value = 7
  generation.value++
  expect(() => writeBookmark(owner, raw, null, options)).toThrow()
  expect(readBookmark(currentQueryIdentity())).toBe(raw)
})

it('blocks overlapping requests across remounts and requires review on uncertain outcomes', async () => {
  const { wrapper, select, click } = await render()
  vi.spyOn(transactionApi, 'getById').mockImplementation(async id => ({ ...row, id }))
  let fail!: () => void
  const send = vi.spyOn(transactionApi, 'batchDelete').mockReturnValue(new Promise<void>((_, reject) => {
    fail = () => reject(new Error('timeout'))
  }))
  await select()
  await click('确认删除 2 笔')
  await expect(transactionCommands.batchDelete(currentQueryIdentity(), [row])).rejects.toThrow('正在删除')
  fail()
  await flushPromises()
  expect(wrapper.text()).toContain('删除结果待核对')
  expect(wrapper.text()).not.toContain('确认删除 2 笔')
  expect(send).toHaveBeenCalledTimes(1)
})

it('keeps the current URL and reports storage failure without claiming success', async () => {
  const { wrapper, click, router } = await render('/transactions?type=expense')
  await click('筛选书签')
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() { throw Error('quota') } })
  await click('保存筛选')
  expect(wrapper.get('.dialog').text()).toContain('存储不可用')
  expect(wrapper.get('.dialog').text()).not.toContain('已保存到本机')
  expect(router.currentRoute.value.query).toEqual({ type: 'expense' })
})
