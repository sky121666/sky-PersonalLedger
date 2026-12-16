// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { ledgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { accountApi } from '@/modules/accounts'
import { debtApi, type DebtOperation, type DebtOperationDetails } from './debtApi'
import DebtPage from './pages/DebtPage.vue'

const views: VueWrapper[] = []
const payment: DebtOperation = { id: 'payment', kind: 'payment', account_id: null, standalone_plan_id: 'plan',
  source_account_id: null, source_kind: 'external', amount: 100, unapplied_amount: 0, unplanned_payment: 0,
  payment_id: null, reversal_of: null, reversed_by: null, occurred_at: '2026-11-06T01:00:00Z', created_at: '2026-11-06T01:00:00Z' }
const receipt: DebtOperationDetails = { operation: payment, allocations: [], account_effects: [], transactions: [],
  unallocated_amount: 100, active_allocations: [] }
beforeEach(() => {
  sessionStorage.clear()
  bindSessionPort({ accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(debtApi, 'capabilities').mockResolvedValue({ contract_version: 1, multiple_plans: true,
    explicit_allocation: true, reversal: true, managed_accounts: 'new_accounts_only', external_cash_interest: false, operation_history: true })
  vi.spyOn(debtApi, 'plans').mockResolvedValue([])
  vi.spyOn(debtApi, 'operations').mockResolvedValue([payment])
  vi.spyOn(debtApi, 'details').mockResolvedValue(receipt)
  vi.spyOn(debtApi, 'send').mockResolvedValue(payment)
})
afterEach(async () => {
  views.splice(0).forEach(view => view.unmount())
  await flushPromises()
  ledgerQueryClient.clear()
  document.body.innerHTML = ''
  sessionStorage.clear()
  vi.restoreAllMocks()
})
async function host() {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/reminders', component: { render: () => null } }] })
  await router.push('/reminders')
  const view = mount(defineComponent({ setup: () => () => h(DesignSystemProvider, null, {
    default: () => h(DebtPage, { embedded: true, active: true }),
  }) }), { attachTo: document.body, global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]] } })
  views.push(view)
  await flushPromises()
  return view
}
function button(text: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === text)
}

it('checks tracked principal independently of interest and never rounds an open balance to complete', async () => {
  const plan = { id: 'a', name: '追踪', account_id: null, original_principal: 1000, opening_principal: 800,
    principal_paid: 100, principal_balance: 700, interest_paid: 88, interest_balance: 77, estimated_interest: 34,
    status: 'active', version: 1, created_at: payment.created_at }
  vi.mocked(debtApi.plans).mockResolvedValue([plan,
    { ...plan, id: 'b', principal_paid: 799.99, principal_balance: 0.01 },
    { ...plan, id: 'c', principal_paid: 801, principal_balance: 0 },
    { ...plan, id: 'd', principal_balance: 701 },
    { ...plan, id: 'e', opening_principal: 0, principal_balance: 0, principal_paid: 0 },
    { ...plan, id: 'f', status: 'cancelled' },
  ])
  const view = await host()
  expect(view.findAll('.principal-progress .track')).toHaveLength(2)
  expect(view.text()).toContain('12.5%')
  expect(view.text()).toContain('>99.9%')
  expect(view.text()).toContain('已付本金超过追踪起点')
  expect(view.text()).toContain('本金构成不一致')
})

it('restores keyboard focus after the first load retry removes the error panel', async () => {
  vi.mocked(debtApi.plans).mockRejectedValueOnce(Error('读取失败'))
  const view = await host()
  const retry = button('重新加载')!
  retry.focus(); retry.click()
  await flushPromises()
  expect(view.text()).toContain('暂无分期计划')
  expect(document.activeElement).toBe(view.get('h2[tabindex="-1"]').element)
  expect(debtApi.send).not.toHaveBeenCalled()
})

it('retries the failed receipt in place using the same operation without issuing a write', async () => {
  vi.mocked(debtApi.details).mockRejectedValueOnce(Error('凭证暂不可用'))
  const view = await host()
  await view.get('[aria-label="查看凭证 登记付款 payment"]').trigger('click')
  await flushPromises()
  expect(document.body.textContent).toContain('凭证暂不可用')
  const retry = button('重新加载凭证')
  expect(retry, 'receipt failures must offer recovery without closing the task').toBeDefined()
  retry!.focus(); retry!.click()
  await flushPromises()
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('凭证号 payment')
  expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true)
  expect(vi.mocked(debtApi.details).mock.calls.map(args => args[0])).toEqual(['payment', 'payment'])
  expect(debtApi.send).not.toHaveBeenCalled()
})

it('focuses the validation summary and keeps the entered plan name without sending an invalid plan', async () => {
  await host()
  button('新建计划')!.click()
  await flushPromises()
  const name = document.querySelector<HTMLInputElement>('[aria-label="计划名称"]')!
  name.value = '保留的计划'; name.dispatchEvent(new Event('input', { bubbles: true }))
  const principal = document.querySelector<HTMLInputElement>('[aria-label="开始追踪时本金"]')!
  principal.value = '20'; principal.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
  button('保存计划')!.click()
  await flushPromises()
  const error = document.querySelector('[role="dialog"] [role="alert"]')
  expect(error?.textContent).toContain('开始追踪时本金不能超过原始本金')
  expect(document.activeElement).toBe(error)
  expect(name.value).toBe('保留的计划')
  expect(debtApi.send).not.toHaveBeenCalled()
})
