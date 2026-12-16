// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity, ledgerQueryClient } from '@/platform/query'
import client from '@/platform/http/client'
import { accountApi, type Account } from '@/modules/accounts'
import { categoryApi, tagApi, type Category, type Tag } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import TransactionsPage from './TransactionsPage.vue'
import { transactionApi, type Transaction } from './api'
import { batchEditable, readBatch, updateBatch } from './batchUpdate'

const adapter = client.defaults.adapter
const base: Transaction = {
  id: 'a', type: 'expense', amount: 12.34, account_id: 'cash', category_id: null, to_account_id: null,
  transaction_date: '2026-12-04T10:00:00', remark: '午餐', source: 'manual', tags: '["原标签"]', images: '',
}
afterEach(() => {
  client.defaults.adapter = adapter
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function session() {
  bindSessionPort({ userId: 7, accessToken: null, sessionGeneration: 3, refresh: async () => false, clearSession() {}, onExpired() {} })
}

it('blocks managed entries, invalid sizes, stale owners and mixed categories before transport', async () => {
  session()
  for (const patch of [{ source: 'system' }, { type: 'transfer' }, { reminder_id: 'r' }, { recurring_id: 'r' },
    { debt_operation_id: 'd' }, { source: 'unknown' }, { interest_amount: 1 }]) {
    expect(batchEditable({ ...base, ...patch } as Transaction)).toBe(false)
  }
  const owner = currentQueryIdentity()
  const row = { ...base, edit_version: 'v' }
  const send = vi.fn()
  client.defaults.adapter = send
  await expect(readBatch(owner, Array.from({ length: 101 }, (_, i) => String(i)), new AbortController().signal)).rejects.toThrow()
  await expect(updateBatch(owner, [row, { ...row, id: 'b', type: 'income' }], { category_id: 'food' })).rejects.toThrow()
  await expect(updateBatch({ ...owner, sessionGeneration: 1 }, [row], { tags: [] })).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
})

it('does not report success on an unknown count or retry the same request', async () => {
  session()
  const send = vi.fn(async config => ({
    data: { code: 0, data: {} }, status: 200, statusText: 'OK', headers: {}, config,
  }))
  client.defaults.adapter = send
  await expect(updateBatch(currentQueryIdentity(), [{ ...base, edit_version: 'v' }], { tags: [] })).rejects.toThrow('修改结果待核对')
  expect(send).toHaveBeenCalledTimes(1)
})

it.each([
  ['category_id', 'food', { category_id: 'food' }],
  ['account_id', 'card', { account_id: 'card' }],
  ['tags', '家庭', { tags: ['家庭'] }],
  ['tags', '', { tags: [] }],
] as const)('selects two rows and confirms %s %s again after conflict', async (field, value, patch) => {
  session()
  vi.stubGlobal('innerWidth', 320)
  const list: Transaction[] = [base, { ...base, id: 'b' }, { ...base, id: 'c', type: 'transfer' }]
  vi.spyOn(transactionApi, 'getList').mockResolvedValue({ list, total: 3, page: 1, page_size: 20 })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [
    { id: 'card', name: '银行卡' }, { id: 'old', name: '归档', is_archived: true },
  ] as Account[], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([
    { id: 'food', type: 'expense', name: '餐饮' }, { id: 'earn', type: 'income', name: '工资' },
  ] as Category[])
  vi.spyOn(tagApi, 'list').mockResolvedValue([{ id: 'tag', name: '家庭' } as Tag])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
  const posts: unknown[] = []
  client.defaults.adapter = async config => {
    const id = config.url!.split('/').pop()
    const post = config.method === 'post'
    if (post) {
      expect(config.url).toBe('/transactions/batch-update')
      posts.push(JSON.parse(config.data))
    }
    const data = post ? { updated: 1 } : { ...base, id, edit_version: id + '-' + posts.length }
    return { data: { code: post && posts.length === 1 ? 40914 : 0, data }, status: 200, statusText: 'OK', headers: {}, config }
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/transactions', component: TransactionsPage }] })
  await router.push('/transactions')
  const wrapper = mount(TransactionsPage, { global: {
    plugins: [router, [VueQueryPlugin, { queryClient: ledgerQueryClient }]],
    stubs: {
      FinancePage: { template: '<main><slot name="actions" /><slot /></main>' },
      AppDialog: { template: '<section><slot /><slot name="footer" /></section>' },
      DynamicIcon: true, TransactionDialog: true, ActionMenu: true,
    },
  } })
  async function click(label: string) {
    await wrapper.findAll('button').find(button => button.text() === label)!.trigger('click')
    await flushPromises()
  }
  try {
    await flushPromises()
    await click('多选')
    const checks = wrapper.findAll('.batch-check input')
    expect(checks[2]!.attributes('disabled')).toBeDefined()
    await checks[0]!.setValue(true)
    await checks[1]!.setValue(true)
    await click('批量修改')
    await wrapper.get('.batch-form select').setValue(field)
    expect(wrapper.text()).not.toContain('工资')
    expect(wrapper.text()).not.toContain('归档')
    if (field === 'tags') await wrapper.findAll('.batch-form input')[value ? 0 : 1]!.setValue(true)
    else await wrapper.findAll('.batch-form select')[1]!.setValue(value)
    await click('核对修改')
    expect(wrapper.text()).toContain('预计修改 2 笔')
    expect(posts).toEqual([])
    await click('确认修改')
    expect(wrapper.text()).toContain('整批未修改')
    await click('刷新并重新核对')
    await click('核对修改')
    expect(posts).toHaveLength(1)
    await click('确认修改')
    expect(posts).toEqual([0, 1].map(i => ({
      items: ['a', 'b'].map(id => ({ id, expected_revision: id + '-' + i })), ...patch,
    })))
    expect(wrapper.text()).toContain('多选')
  } finally {
    wrapper.unmount()
  }
})
