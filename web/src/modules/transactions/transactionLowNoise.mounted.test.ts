// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import { bindSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from '@/platform/query'
import { accountApi } from '@/modules/accounts'
import { categoryApi, tagApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import TransactionsPage from './TransactionsPage.vue'
import { transactionApi, type Transaction } from './api'

const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
})

function stubApis(total: number) {
  bindSessionPort({ userId: 7, accessToken: 'fixture', sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  const list = [{
    id: 'tx-1', type: 'expense', amount: 28, account_id: 'cash', category_id: 'food',
    account: { id: 'cash', name: '现金' },
    category: { id: 'food', name: '餐饮', icon: '🍽️' },
    transaction_date: '2025-11-04T10:00:00', remark: '午餐', source: 'manual', tags: '[]', images: '',
  } as Transaction]
  vi.spyOn(transactionApi, 'getList').mockResolvedValue({ list, total, page: 1, page_size: 20 })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([])
  vi.spyOn(tagApi, 'list').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
}

async function render(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/transactions', component: TransactionsPage }] })
  await router.push(path)
  const wrapper = mount(TransactionsPage, { global: {
    plugins: [router, [VueQueryPlugin, { queryClient: ledgerQueryClient }]],
    stubs: {
      FinancePage: { template: '<main><slot name="actions" /><slot /></main>' },
      TransactionDialog: true, DynamicIcon: true,
      ActionMenu: { props: ['label'], template: '<button type="button" :aria-label="label">操作</button>' },
    },
  } })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

it('removes a range as one condition, replays it on back and keeps statistics scope when clearing', async () => {
  stubApis(1)
  const wrapper = await render('/transactions?scope=statistics&type=income&with_summary=true&min_amount=10&max_amount=90&tag_name=A%20%C2%B7%20B')
  const router = wrapper.vm.$router
  expect(wrapper.get('.transaction-filter-count').text()).toBe('3')
  expect(wrapper.find('[aria-label="移除收入筛选"]').exists()).toBe(false)
  await wrapper.get('[aria-label="移除金额 10–90筛选"]').trigger('click')
  await flushPromises()
  const scope = { scope: 'statistics', type: 'income', with_summary: 'true' }
  expect(router.currentRoute.value.query).toEqual({ ...scope, tag_name: 'A · B' })
  router.back()
  await flushPromises()
  expect(wrapper.find('[aria-label="移除金额 10–90筛选"]').exists()).toBe(true)
  await wrapper.get('[aria-label="清除筛选"]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual(scope)
  expect(wrapper.find('[aria-label="清除筛选"]').exists()).toBe(false)
})

it('keeps a keyword only in the search field without repeating a filter-summary tag', async () => {
  stubApis(1)
  const wrapper = await render('/transactions?keyword=%E5%8D%88%E9%A4%90')
  expect((wrapper.get('input[aria-label="搜索"]').element as HTMLInputElement).value).toBe('午餐')
  expect(wrapper.find('.transaction-filter-summary').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('搜索：午餐')
  // 筛选数量仍反映当前生效的关键词条件。
  expect(wrapper.get('.transaction-filter-count').text()).toBe('1')
})

it('retains extra conditions, the count badge and the clear action alongside a keyword', async () => {
  stubApis(1)
  const wrapper = await render('/transactions?keyword=%E5%8D%88%E9%A4%90&type=expense')
  const summary = wrapper.get('.transaction-filter-summary')
  expect(summary.text()).toContain('支出')
  expect(summary.text()).not.toContain('搜索：午餐')
  expect(summary.find('[aria-label="清除筛选"]').exists()).toBe(true)
  expect(wrapper.get('.transaction-filter-count').text()).toBe('2')
})

it('does not repeat the total record count once the whole page is loaded, while keeping the loaded subtotal', async () => {
  stubApis(1)
  const wrapper = await render('/transactions')
  expect(wrapper.find('.finance-list-footer').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('已加载 1 条记录')
  expect(wrapper.text()).toContain('已加载小计')
  expect(wrapper.get('.transaction-amount').text()).toBe('−28.00')
})

it('keeps the load-more footer when additional records are available', async () => {
  stubApis(3)
  const wrapper = await render('/transactions')
  expect(wrapper.find('.finance-list-footer').exists()).toBe(true)
  expect(wrapper.text()).toContain('已加载 1 条记录')
})
