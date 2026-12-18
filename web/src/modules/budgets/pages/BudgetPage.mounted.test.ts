// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { Pause } from '@lucide/vue'
import { createLedgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { categoryApi } from '@/modules/classification'
import { familyApi, type FamilyMember } from '@/modules/family'
import { Trash2 } from '@lucide/vue'
import { budgetApi, type Budget, type BudgetListResponse } from '../api'
import BudgetPage from './BudgetPage.vue'

const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

async function budgetPage(data: BudgetListResponse, month = '2026-10', members: FamilyMember[] = []) {
  bindSessionPort({
    accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(budgetApi, 'getList').mockResolvedValue(data)
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue(members)
  const client = createLedgerQueryClient()
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/budgets', component: { template: '<div />' } },
    { path: '/family', component: { template: '<div />' } },
    { path: '/transactions', component: { template: '<div />' } },
  ] })
  await router.push(`/budgets?month=${month}`)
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
  expect(view.get('details').text()).toContain('额度未记录 · 不计算剩余和使用率')
  const content = view.get('[aria-label="预算内容"]')
  expect(content.text()).not.toContain('额度未记录 · 不计算剩余和使用率')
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
  { percentage: 0, remaining: 875, threshold: 80, now: '0', color: '--ledger-action' },
  { percentage: 79.5, remaining: 875, threshold: 80, now: '79.5', color: '--ledger-action' },
  { percentage: 80, remaining: 875, threshold: 80, now: '80', color: '--ledger-warning-text' },
  { percentage: 50, remaining: 875, threshold: 50, now: '50', color: '--ledger-warning-text' },
  { percentage: 100, remaining: 875, threshold: 80, now: '100', color: '--ledger-warning-text' },
  { percentage: 101, remaining: -0.01, threshold: 80, now: '100', color: '--ledger-error-text' },
  { percentage: 100, remaining: 0, threshold: 80, now: '100', color: '--ledger-action' },
  { percentage: 137.25, remaining: 875, threshold: 80, now: '100', color: '--ledger-warning-text' },
  { percentage: -12.5, remaining: 875, threshold: 80, now: '0', color: '--ledger-action' },
])('exposes named progress at $percentage%, driven by the real balance and user threshold $threshold', async ({ percentage, remaining, threshold, now, color }) => {
  const view = await budgetPage(allBudgetScopes({ percentage, remaining, alert_threshold: threshold }))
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

it('reports remaining, exactly used up and overspent amounts from the real balance on every scope', async () => {
  const overspent = await budgetPage(allBudgetScopes({ remaining: -0.01, percentage: 101 }))
  expect(overspent.get('[aria-label="预算内容"]').text().match(/超支 ¥0\.01/g)).toHaveLength(3)
  expect(overspent.find('[aria-valuetext="已使用 101%"]').exists()).toBe(true)

  const usedUp = await budgetPage(allBudgetScopes({ remaining: 0, percentage: 100 }))
  expect(usedUp.get('[aria-label="预算内容"]').text().match(/刚好用完/g)).toHaveLength(3)

  const remaining = await budgetPage(allBudgetScopes({ remaining: 875, percentage: 12.5 }))
  expect(remaining.get('[aria-label="预算内容"]').text().match(/剩余 ¥875/g)).toHaveLength(3)
})

it('folds the month timeline into a tick on the single budget bar, with daily allowance only for a positive balance', async () => {
  const ledgerToday = new Date(Date.now() + 28800_000)
  const currentMonth = `${ledgerToday.getUTCFullYear()}-${String(ledgerToday.getUTCMonth() + 1).padStart(2, '0')}`
  const view = await budgetPage({
    total_budget: {
      id: 'total', category_id: null, amount: 1000, spent: 600, remaining: 400, percentage: 60,
      alert_threshold: 80, is_active: true, scope_basis: 'recorded', latest_revision: 1,
    },
    category_budgets: [], member_budgets: [],
    metadata: {
      contract_version: 1, month: currentMonth, current_month: currentMonth, next_month: '2026-12',
      month_timezone: 'CST', month_utc_offset_seconds: 28800, month_timezone_basis: 'server_local',
      unknown_scope_count: 0,
    },
  }, currentMonth)

  // One bar only: the month timeline is a tick, not a second progress bar.
  expect(view.findAll('[role="progressbar"]').map(bar => bar.attributes('aria-label'))).toEqual([
    '月度总预算使用率',
  ])
  const text = view.get('[aria-label="预算内容"]').text()
  expect(text).toMatch(/月进度 \d+%/)
  expect(text).toContain('日均可用 ¥')
  expect(text).not.toContain('本月第')
  const tick = view.get('.budget-month-tick')
  expect((tick.element as HTMLElement).style.left).toMatch(/^\d+%$/)

  const otherMonth = await budgetPage({
    ...allBudgetScopes(),
    metadata: {
      contract_version: 1, month: '2026-10', current_month: '2026-10', next_month: '2026-11',
      month_timezone: 'UTC', month_utc_offset_seconds: 0, month_timezone_basis: 'server_local',
      unknown_scope_count: 0,
    },
  }, '2026-09')
  expect(otherMonth.find('.budget-month-tick').exists()).toBe(false)
  const otherText = otherMonth.get('[aria-label="预算内容"]').text()
  expect(otherText).not.toContain('月进度')
  expect(otherText).not.toContain('日均可用')
})

it('does not repeat an overspend or warn on an exactly used-up total', async () => {
  const usedUp = await budgetPage(allBudgetScopes({ remaining: 0, percentage: 100 }))
  const usedText = usedUp.get('[aria-label="预算内容"]').text()
  expect(usedText).not.toContain('接近预算上限')
  expect(usedText).not.toContain('已超出预算')
  expect(usedText).not.toContain('本月已超支')

  const overspent = await budgetPage(allBudgetScopes({ remaining: -0.01, percentage: 101 }))
  const overText = overspent.get('[aria-label="预算内容"]').text()
  expect(overText.match(/超支/g)).toHaveLength(3)
  expect(overText).not.toContain('已超预算')
  expect(overText).not.toContain('本月已超支')
  expect(overText).not.toContain('接近预算上限')
})

it('reports missing remaining data plainly and keeps the trial note in one collapsible block', async () => {
  const missing = await budgetPage(allBudgetScopes({ remaining: null, percentage: null }))
  const missText = missing.get('[aria-label="预算内容"]').text()
  expect(missText).toContain('剩余暂不可用')
  expect(missText).not.toContain('数据冲突')

  const trial = await budgetPage(allBudgetScopes({ scope_basis: 'current_settings_trial' }))
  expect(trial.get('details').text()).toContain('按当前设置试算 · 不是该月额度记录')
  const content = trial.get('[aria-label="预算内容"]').text()
  expect(content).not.toContain('按当前设置试算 · 不是该月额度记录')
  expect(content).toContain('试算')
  expect(content).not.toContain('¥¥')
  expect(content).toContain('¥1,000')
})

it('folds the empty member state into a compact add entry', async () => {
  const member = await budgetPage(
    { total_budget: null, category_budgets: [], member_budgets: [] },
    '2026-10',
    [{ id: 'parent', name: '家人', relationship: '', avatar: '', color: '#007aff', sort_order: 0, is_default: true, is_enabled: true }],
  )
  const region = member.get('[aria-label="预算内容"]')
  expect(region.find('.budget-member-empty').exists()).toBe(false)
  expect(region.get('.budget-member-add').text()).toContain('添加成员预算')

  const noMembers = await budgetPage({ total_budget: null, category_budgets: [], member_budgets: [] })
  expect(noMembers.get('.budget-member-add').text()).toContain('创建家庭成员')
  expect(noMembers.get('.budget-member-add').text()).not.toContain('暂无启用成员')

  const disabledMembers = await budgetPage(
    { total_budget: null, category_budgets: [], member_budgets: [] },
    '2026-10',
    [{ id: 'parent', name: '家人', relationship: '', avatar: '', color: '#007aff', sort_order: 0, is_default: false, is_enabled: false }],
  )
  expect(disabledMembers.get('.budget-member-add').text()).toContain('暂无启用成员')
  expect(disabledMembers.get('.budget-member-add').text()).toContain('管理家庭成员')
})

it('uses a pause icon with a named stop action and no delete affordance', async () => {
  const view = await budgetPage(allBudgetScopes())
  const stopButtons = view.findAll('button[aria-label^="停用"]')
  expect(stopButtons.map(button => button.attributes('aria-label'))).toEqual([
    '停用测试成员的餐饮', '停用餐饮预算',
  ])
  expect(view.findAllComponents(Pause)).toHaveLength(2)
  expect(view.findAllComponents(Trash2)).toHaveLength(0)
})

it('surfaces anomalous and data-bearing category budgets before quiet ones', async () => {
  const category = (id: string, name: string, remaining: number, spent: number, percentage: number): Budget => ({
    id, category_id: id, category_name: name, amount: 100, spent, remaining, percentage,
    alert_threshold: 80, is_active: true, scope_basis: 'recorded', latest_revision: 1,
  })
  const view = await budgetPage({
    total_budget: null,
    category_budgets: [
      category('quiet', '安静', 100, 0, 10),
      category('over', '超支', -1, 101, 101),
      category('data', '有数据', 80, 20, 20),
    ],
    member_budgets: [],
  })
  expect(view.findAll('.budget-row-title').map(node => node.text())).toEqual(['超支', '有数据', '安静'])
})
