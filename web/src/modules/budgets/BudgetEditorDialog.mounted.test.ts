// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import UForm from '@nuxt/ui/components/Form.vue'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient } from '@/platform/query'
import BudgetEditorDialog from './BudgetEditorDialog.vue'
import { budgetApi } from './api'
import type { FamilyMember } from '@/modules/family'
import type { BudgetEditorOptions } from './useBudgetEditor'

const disposals: (() => void)[] = []
beforeEach(() => {
  bindSessionPort({
    accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(budgetApi, 'setRevision').mockResolvedValue({ revision: 7 } as never)
})
afterEach(async () => {
  disposals.splice(0).forEach(dispose => dispose())
  await flushPromises()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

async function editor(withMetadata = true, overrides: Partial<BudgetEditorOptions> = {}) {
  const client = createLedgerQueryClient()
  const router = createRouter({
    history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }],
  })
  await router.push('/')
  const options = reactive<BudgetEditorOptions>({
    target: { mode: 'total', budget: {
      id: 'total', category_id: null, amount: null, remaining: null, percentage: null,
      spent: 125, alert_threshold: 80, is_active: false, scope_basis: 'unknown', latest_revision: 6,
    } },
    categories: [], categoryBudgets: [], memberBudgets: [], members: [],
    metadata: withMetadata ? {
      contract_version: 1, month: '2026-11', current_month: '2026-11', next_month: '2026-12',
      month_timezone: 'UTC', month_utc_offset_seconds: 0, month_timezone_basis: 'server_local', unknown_scope_count: 1,
    } : undefined,
    ...overrides,
  })
  const saved = vi.fn()
  const wrapper = mount(defineComponent({
    setup: () => () => h(DesignSystemProvider, null, {
      default: () => h(BudgetEditorDialog, { ...options, returnFocus: null, fallbackFocus: null, onSaved: saved }),
    }),
  }), { attachTo: document.body, global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { wrapper.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  const dialog = wrapper.findComponent(BudgetEditorDialog)
  const input = () => document.querySelector<HTMLInputElement>('input[name="amount"]')!
  async function enter(value: string) {
    input().value = value
    input().dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
  }
  async function submit() {
    document.querySelector('form#budget-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
  }
  return { wrapper, dialog, options, input, enter, submit, saved }
}

it('mounts the real UForm, rejects lossy decimals inline and submits an exact revision through the budget editor', async () => {
  const view = await editor()
  expect(view.wrapper.findComponent(UForm).exists()).toBe(true)
  expect(view.input().value).toBe('')
  await view.enter('1.001')
  await view.submit()
  expect(budgetApi.setRevision).not.toHaveBeenCalled()
  expect(document.querySelector('#budget-form')?.textContent).toContain('最多两位小数')
  expect(view.input().getAttribute('aria-invalid')).toBe('true')
  const errorId = view.input().getAttribute('aria-describedby')
  expect(errorId).toBeTruthy()
  expect(document.getElementById(errorId!)?.getAttribute('role')).toBe('alert')
  expect(document.getElementById(errorId!)?.textContent).toContain('最多两位小数')
  expect(document.activeElement).toBe(view.input())
  expect(view.input().value).toBe('1.001')
  await view.enter('250.25')
  await view.submit()
  expect(budgetApi.setRevision).toHaveBeenCalledExactlyOnceWith({
    amount: 250.25, alert_threshold: 80, expected_revision: 6, effective_month: '2026-11', is_active: true,
  }, expect.objectContaining({ _sessionGeneration: 3 }))
  expect(view.saved).toHaveBeenCalledOnce()
})

it('keeps a nullable allowance empty and blocks both the save control and a forced submit without metadata', async () => {
  const view = await editor(false)
  expect(view.input().value).toBe('')
  await view.enter('250')
  expect(document.querySelector<HTMLButtonElement>('button[type="submit"][form="budget-form"]')?.disabled).toBe(true)
  await view.submit()
  expect(budgetApi.setRevision).not.toHaveBeenCalled()
  expect(view.saved).not.toHaveBeenCalled()
  expect(document.querySelector('#budget-form')?.textContent).toContain('当前服务尚不支持按生效月保存预算')
})

it('retries the frozen original request through UForm after the service month and latest version change', async () => {
  const view = await editor()
  vi.mocked(budgetApi.setRevision).mockRejectedValueOnce(Error('response lost'))
  await view.enter('250.25')
  const month = document.querySelector<HTMLSelectElement>('select[name="effective_month"]')!
  month.value = '2026-12'
  month.dispatchEvent(new Event('change', { bubbles: true }))
  await view.submit()
  expect(view.input().disabled).toBe(true)
  expect(document.querySelector('button[form="budget-form"]')?.textContent).toContain('重试原请求')
  view.options.metadata!.current_month = '2026-12'
  view.options.metadata!.next_month = '2027-01'
  view.options.target.budget!.latest_revision = 7
  await flushPromises()
  await view.submit()
  expect(vi.mocked(budgetApi.setRevision).mock.calls.map(([request]) => request)).toEqual([
    { amount: 250.25, alert_threshold: 80, expected_revision: 6, effective_month: '2026-12', is_active: true },
    { amount: 250.25, alert_threshold: 80, expected_revision: 6, effective_month: '2026-12', is_active: true },
  ])
  expect(view.saved).toHaveBeenCalledOnce()
})

it('reloads a conflicting budget in place and requires review before saving the retained draft against the new version', async () => {
  const view = await editor()
  vi.mocked(budgetApi.setRevision).mockRejectedValueOnce(Object.assign(Error('version changed'), { status: 409 }))
  const latest = { ...view.options.target.budget!, amount: 900, is_active: true, scope_basis: 'recorded' as const, latest_revision: 8, effective_month: '2026-11' }
  const reading = vi.spyOn(budgetApi, 'getList').mockResolvedValue({
    total_budget: latest, category_budgets: [], member_budgets: [], metadata: view.options.metadata,
  })
  await view.enter('250.25')
  await view.submit()
  expect(view.input().value).toBe('250.25')
  expect(view.input().disabled).toBe(true)
  const reload = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('重新加载最新版'))
  expect(reload, 'a conflict must have an in-place recovery action').toBeDefined()
  reload!.click()
  await flushPromises()
  expect(reading).toHaveBeenCalledExactlyOnceWith('2026-11', expect.any(Object))
  expect(document.querySelector('[aria-label="最新预算规则"]')?.textContent).toContain('900')
  expect(view.input().value).toBe('250.25')
  expect(view.input().disabled).toBe(true)
  await view.submit()
  expect(budgetApi.setRevision).toHaveBeenCalledTimes(1)
  const resume = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('已核对，继续编辑'))
  expect(resume).toBeDefined()
  resume!.click()
  await flushPromises()
  expect(view.input().disabled).toBe(false)
  expect(view.input().value).toBe('250.25')
  await view.submit()
  expect(vi.mocked(budgetApi.setRevision).mock.calls.map(([request]) => request)).toEqual([
    { amount: 250.25, alert_threshold: 80, expected_revision: 6, effective_month: '2026-11', is_active: true },
    { amount: 250.25, alert_threshold: 80, expected_revision: 8, effective_month: '2026-11', is_active: true },
  ])
  expect(view.saved).toHaveBeenCalledOnce()
})

it('retains the conflicting draft and blocks save when reading the latest budget fails', async () => {
  const view = await editor()
  vi.mocked(budgetApi.setRevision).mockRejectedValueOnce(Object.assign(Error('version changed'), { status: 409 }))
  vi.spyOn(budgetApi, 'getList').mockRejectedValue(Error('latest unavailable'))
  await view.enter('250.25')
  await view.submit()
  const reload = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('重新加载最新版'))
  expect(reload, 'a conflict must remain recoverable after a failed read').toBeDefined()
  reload!.click()
  await flushPromises()
  expect(document.querySelector('#budget-form')?.textContent).toContain('latest unavailable')
  expect(view.input().value).toBe('250.25')
  expect(view.input().disabled).toBe(true)
  expect(document.querySelector<HTMLButtonElement>('button[form="budget-form"]')?.disabled).toBe(true)
  expect(view.saved).not.toHaveBeenCalled()
  expect(budgetApi.setRevision).toHaveBeenCalledTimes(1)
})

it('keeps an expired original effective month visible after review and requires an explicit valid month before saving', async () => {
  const view = await editor()
  vi.mocked(budgetApi.setRevision).mockRejectedValueOnce(Object.assign(Error('version changed'), { status: 409 }))
  vi.spyOn(budgetApi, 'getList').mockResolvedValue({
    total_budget: { ...view.options.target.budget!, amount: 900, latest_revision: 8, effective_month: '2026-11' },
    category_budgets: [], member_budgets: [],
    metadata: { ...view.options.metadata!, current_month: '2026-12', next_month: '2027-01' },
  })
  await view.enter('250.25')
  await view.submit()
  const reload = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('重新加载最新版'))
  reload!.click()
  await flushPromises()
  const resume = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('已核对，继续编辑'))
  resume!.click()
  await flushPromises()
  const month = document.querySelector<HTMLSelectElement>('select[name="effective_month"]')!
  expect(month.value).toBe('2026-11')
  expect(month.selectedOptions[0]?.textContent).toContain('需重新选择')
  await view.submit()
  expect(budgetApi.setRevision).toHaveBeenCalledTimes(1)
  month.value = '2026-12'
  month.dispatchEvent(new Event('change', { bubbles: true }))
  await view.submit()
  expect(budgetApi.setRevision).toHaveBeenLastCalledWith({
    amount: 250.25, alert_threshold: 80, expected_revision: 8, effective_month: '2026-12', is_active: true,
  }, expect.any(Object))
  expect(view.input().value).toBe('250.25')
})

it.each([
  ['recorded', 500, '额度 ¥500'],
  ['inactive', null, '已停用'],
  ['unknown', null, '额度未记录'],
] as const)('reviews an existing %s member budget before an add can write', async (basis, amount, label) => {
  const parent: FamilyMember = {
    id: 'parent', name: '家人', relationship: '', avatar: '', color: '#007aff',
    sort_order: 1, is_enabled: true, is_default: true,
  }
  const existing = {
    id: 'existing', member_id: 'parent', category_id: null, amount, alert_threshold: 80,
    latest_revision: 3, scope_basis: basis, is_active: basis === 'recorded',
  }
  const view = await editor(true, {
    target: { mode: 'member', budget: null }, members: [parent], memberBudgets: [existing],
  })
  expect(document.querySelector<HTMLSelectElement>('select[name="member_id"]')?.value).toBe('parent')
  await view.enter('650')
  await view.submit()
  expect(budgetApi.setRevision).not.toHaveBeenCalled()
  expect(view.saved).not.toHaveBeenCalled()
  const review = document.querySelector('[aria-label="预算版本核对"]')!
  expect(review.textContent).toContain('该范围已有预算')
  expect(review.textContent).toContain('原输入：¥650')
  expect(view.input().value).toBe('650')
  expect(view.input().disabled).toBe(true)
  expect(document.querySelector<HTMLButtonElement>('button[form="budget-form"]')?.disabled).toBe(true)

  const reading = vi.spyOn(budgetApi, 'getList').mockResolvedValue({
    total_budget: null, category_budgets: [], member_budgets: [existing], metadata: view.options.metadata,
  })
  const reload = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('重新加载最新版'))
  expect(reload).toBeDefined()
  reload!.click()
  await flushPromises()
  expect(reading).toHaveBeenCalledExactlyOnceWith('2026-11', expect.any(Object))
  expect(document.querySelector('[aria-label="最新预算规则"]')?.textContent).toContain(label)
  expect(view.input().value).toBe('650')
  await view.submit()
  expect(budgetApi.setRevision).not.toHaveBeenCalled()

  const resume = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('已核对，继续编辑'))
  expect(resume).toBeDefined()
  resume!.click()
  await flushPromises()
  expect(view.input().disabled).toBe(false)
  expect(view.input().value).toBe('650')
  await view.submit()
  expect(budgetApi.setRevision).toHaveBeenCalledExactlyOnceWith({
    member_id: 'parent', amount: 650, alert_threshold: 80, expected_revision: 3, effective_month: '2026-11', is_active: true,
  }, expect.objectContaining({ _sessionGeneration: 3 }))
  expect(view.saved).toHaveBeenCalledOnce()
})
