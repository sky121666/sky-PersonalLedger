// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient } from '@/platform/query'
import AccountLogView from './pages/AccountLogPage.vue'
import { accountApi, type Account } from './api'
import { accountLogApi } from './logApi'

const disposals: (() => void)[] = []
const account = { id: 'credit', name: '归档信用卡', type: 'credit', current_balance: -200, is_archived: true } as Account
const response = { list: [{ id: 'used', type: 'expense', account_id: 'credit',
  balance_before: -320, balance_after: -200, amount: 999, remark: '保留服务端余额快照', created_at: '2026-10-29T12:00:00+08:00',
}], total: 1, page: 1, page_size: 50 }

beforeEach(() => {
  bindSessionPort({ accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => true, clearSession() {}, onExpired() {} })
  vi.spyOn(accountApi, 'getById').mockResolvedValue(account)
  vi.spyOn(accountLogApi, 'getByAccountId').mockResolvedValue(response as never)
  vi.spyOn(accountLogApi, 'getAll').mockResolvedValue(response as never)
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

async function page(id = 'credit') {
  const client = createLedgerQueryClient()
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/account-logs/:id?', component: AccountLogView },
    { path: '/accounts', component: { template: '<div />' } },
  ] })
  await router.push(`/account-logs/${id}`)
  const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [router, [VueQueryPlugin, { queryClient: client }]] },
  })
  disposals.push(() => { wrapper.unmount(); client.clear() })
  await flushPromises()
  return { wrapper, router }
}

describe('mounted account log route bridge', () => {
  it.each([
    ['bank_card', -20, 100, '变动后余额 ¥100.00', '余额 ¥-20.00'],
    ['credit', 320, 200, '变动后欠款 ¥200.00', '欠款 ¥320.00'],
    ['credit', -320, -200, '变动后溢缴款 ¥200.00', '溢缴款 ¥320.00'],
    ['loan', -320, -200, '变动后信用余额 ¥200.00', '信用余额 ¥320.00'],
  ])('labels %s history as snapshots without changing the current account balance', async (type, before, after, label, previous) => {
    vi.mocked(accountApi.getById).mockResolvedValue({ ...account, type, current_balance: 500 } as Account)
    vi.mocked(accountLogApi.getByAccountId).mockResolvedValue({ ...response,
      list: [{ ...response.list[0]!, balance_before: before, balance_after: after }],
    } as never)
    const { wrapper } = await page()
    expect(wrapper.get('.log-account-balance').text()).toContain('500.00')
    expect(wrapper.get('.ledger-row summary').text()).toContain(label)
    expect(wrapper.get('.ledger-row summary').text()).not.toContain('当前')
    expect(wrapper.get('.ledger-row-detail').text()).toContain(previous)
    expect(wrapper.get('.ledger-row-detail').text()).not.toContain('当前')
  })

  it('renders archived debt balances from server snapshots and preserves the return-account route', async () => {
    const { wrapper, router } = await page()
    expect(wrapper.get('h1').text()).toBe('归档信用卡 流水')
    expect(wrapper.get('.log-account-balance').text()).toContain('溢缴款¥200.00')
    expect(wrapper.get('.ledger-row summary').text()).toContain('溢缴款减少')
    expect(wrapper.get('.ledger-row summary').text()).toContain('−¥120.00')
    expect(accountLogApi.getByAccountId).toHaveBeenCalledExactlyOnceWith('credit', { page: 1, page_size: 50 },
      expect.objectContaining({ _sessionGeneration: 3, signal: expect.any(AbortSignal) }))
    await wrapper.get('[aria-label="返回账户"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/accounts')
    expect(router.currentRoute.value.query).toEqual({ account_id: 'credit' })
  })

  it('clears account detail when entering the all-account route and reads that separate scope', async () => {
    const { wrapper, router } = await page()
    await router.push('/account-logs')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('账户流水')
    expect(wrapper.get('.ledger-heading').text()).toContain('所有账户')
    expect(wrapper.get('.ledger-row summary').text()).toContain('余额变动')
    expect(wrapper.find('.log-account-balance').exists()).toBe(false)
    expect(accountApi.getById).toHaveBeenCalledTimes(1)
    expect(accountLogApi.getAll).toHaveBeenCalledExactlyOnceWith({ page: 1, page_size: 50 },
      expect.objectContaining({ _sessionGeneration: 3, signal: expect.any(AbortSignal) }))
  })

  it('keeps a failed detail scoped to its account and recovers through the mounted retry button', async () => {
    vi.mocked(accountApi.getById).mockRejectedValueOnce(Error('fixture offline'))
    const { wrapper } = await page('missing')
    expect(wrapper.get('[role="alert"]').text()).toContain('账户信息加载失败')
    expect(wrapper.get('.ledger-heading').text()).toContain('当前账户')
    expect(wrapper.get('.ledger-heading').text()).not.toContain('所有账户')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('h1').text()).toBe('归档信用卡 流水')
  })
})
