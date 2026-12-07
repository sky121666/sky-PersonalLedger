// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createLedgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { categoryApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import { budgetApi, type Budget, type BudgetListResponse } from '../api'
import BudgetPage from './BudgetPage.vue'

const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

async function budgetPage(data: BudgetListResponse) {
  bindSessionPort({
    accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(budgetApi, 'getList').mockResolvedValue(data)
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
  const client = createLedgerQueryClient()
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/budgets', component: { template: '<div />' } },
    { path: '/family', component: { template: '<div />' } },
    { path: '/transactions', component: { template: '<div />' } },
  ] })
  await router.push('/budgets?month=2026-10')
  const view = mount(BudgetPage, { global: { plugins: [router, [VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { view.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  return view
}

it('collapses the complete budget basis while keeping unknown historical allowances and recorded spending visible', async () => {
  const view = await budgetPage({
    total_budget: {
      id: 'total', category_id: null, amount: null, spent: 125, remaining: null, percentage: null,
      alert_threshold: 80, is_active: false, scope_basis: 'unknown', latest_revision: 6,
    },
    category_budgets: [], member_budgets: [],
    metadata: {
      contract_version: 1, month: '2026-10', current_month: '2026-11', next_month: '2026-12',
      month_timezone: 'CST', month_utc_offset_seconds: 28800, month_timezone_basis: 'server_local', unknown_scope_count: 1,
    },
  })
  expect(view.get('details').attributes('open')).toBeUndefined()
  expect(view.get('details').text()).toContain('CST，UTC+8')
  const content = view.get('[aria-label="预算内容"]')
  expect(content.text()).toContain('额度未记录 · 不计算剩余和使用率')
  expect(content.text()).toContain('已用 ¥125')
  expect(content.text()).toContain('剩余额度 —')
  expect(content.element.closest('details')).toBeNull()
  expect(view.find('[role="progressbar"]').exists()).toBe(false)
})

function allBudgetScopes(overrides: Partial<Budget> = {}): BudgetListResponse {
  const total: Budget = {
    id: 'total', category_id: null, amount: 1000, spent: 125, remaining: 875, percentage: 12.5,
    alert_threshold: 90, is_active: true, scope_basis: 'recorded', latest_revision: 6,
    effective_month: '2026-10', ...overrides,
  }
  return {
    total_budget: total,
    category_budgets: [{ ...total, id: 'category', category_id: 'food', category_name: '餐饮' }],
    member_budgets: [{ ...total, id: 'member', member_id: 'member-1', member_name: '测试成员', category_id: 'food', category_name: '餐饮' }],
  }
}

it.each([
  { percentage: 0, now: '0', color: '--ledger-action' },
  { percentage: 79.5, now: '79.5', color: '--ledger-action' },
  { percentage: 80, now: '80', color: '--ledger-warning-text' },
  { percentage: 99.5, now: '99.5', color: '--ledger-warning-text' },
  { percentage: 100, now: '100', color: '--ledger-error-text' },
  { percentage: 137.25, now: '100', color: '--ledger-error-text' },
  { percentage: -12.5, now: '0', color: '--ledger-action' },
])('exposes named progress for every budget scope at $percentage%, preserving the real rate and 80/100 status boundaries', async ({ percentage, now, color }) => {
  const view = await budgetPage(allBudgetScopes({ percentage }))
  const progress = view.findAll('[role="progressbar"]')
  expect(progress.map(bar => bar.attributes('aria-label'))).toEqual([
    '月度总预算使用率', '测试成员的餐饮预算使用率', '餐饮预算使用率',
  ])
  for (const bar of progress) {
    expect(bar.attributes('aria-valuemin')).toBe('0')
    expect(bar.attributes('aria-valuemax')).toBe('100')
    expect(bar.attributes('aria-valuenow')).toBe(now)
    expect(bar.attributes('aria-valuetext')).toBe(`已使用 ${percentage}%`)
    expect(bar.get('div').element.style.width).toBe(`${now}%`)
    expect(bar.get('div').classes()).toContain(`bg-(${color})`)
  }
})

it.each([
  { percentage: null },
  { percentage: undefined },
  { percentage: Number.NaN },
  { percentage: Number.POSITIVE_INFINITY },
  { amount: null },
  { scope_basis: 'unknown' as const },
  { scope_basis: 'inactive' as const },
  { is_active: false },
])('never presents unavailable budget progress as zero: %j', async (overrides) => {
  const view = await budgetPage(allBudgetScopes(overrides))
  expect(view.find('[role="progressbar"]').exists()).toBe(false)
  expect(view.find('[aria-valuenow]').exists()).toBe(false)
  expect(view.get('[aria-label="预算内容"]').text()).not.toMatch(/(?:NaN|Infinity|\d)%/)
  expect(view.findAll('.budget-spent-link').map(link => link.text())).toEqual([
    '已用 ¥125 ›', '已用 ¥125 ›', '已用 ¥125 ›',
  ])
})
