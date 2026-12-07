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

it('F49/F50 keeps full account metadata independent of summary/actions and preserves long monetary text', async () => {
  bindSessionPort({ userId: 7, accessToken: 'fixture', sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  const accountName = '用于每月家庭生活与旅行的大额储蓄账户'
  const destinationName = '长期定投与家庭应急储备账户'
  vi.spyOn(transactionApi, 'getList').mockResolvedValue({
    list: [{
      id: 'long', type: 'transfer', amount: 9007199254740.99,
      account_id: 'source', to_account_id: 'destination', category_id: null,
      account: { id: 'source', name: accountName }, to_account: { id: 'destination', name: destinationName },
      transaction_date: '2025-11-04T10:00:00', remark: '跨账户资金划转', source: 'manual', tags: '[]', images: '',
    } as Transaction], total: 1, page: 1, page_size: 20,
  })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([])
  vi.spyOn(tagApi, 'list').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/transactions', component: TransactionsPage }] })
  await router.push('/transactions')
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
  const row = wrapper.get('.transaction-row')
  const metadata = row.findAll('small').find(item => item.text().includes(accountName))!
  expect(metadata.element.closest('button')).toBeNull()
  expect(metadata.text()).toContain(destinationName)
  expect(row.get('.transaction-amount').text()).toBe('9,007,199,254,740.99')
  expect(row.get('.transaction-open').attributes('aria-label')).toContain('跨账户资金划转')
  expect(row.get('[aria-label^="交易操作"]').attributes('type')).toBe('button')
})
