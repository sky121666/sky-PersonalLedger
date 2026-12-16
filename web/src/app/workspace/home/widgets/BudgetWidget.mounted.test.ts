// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { BudgetSummary } from '@/modules/budgets'
import { createHomeReadModels } from '../readModels'
import BudgetWidget from './BudgetWidget.vue'

it('keeps the trial identity beside amounts until a recorded allowance replaces it', async () => {
  const budget: BudgetSummary = {
    total_amount: 4000, total_spent: 120, percentage: 3, daily_available: 100,
    days_remaining: 12, over_budget_categories: [], scope_basis: 'current_settings_trial',
  }
  const state = (value: BudgetSummary, showAmounts = true) => createHomeReadModels({ budget: value, showAmounts }).budget
  const view = mount(BudgetWidget, { props: { state: state(budget), size: 'small' } })
  try {
    expect(view.text()).toContain('试算')
    expect(view.text()).toContain('剩余 3,880.00')
    expect(view.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('3')
    await view.setProps({ state: { ...state(budget), phase: 'error', error: '预算加载失败' } })
    expect(view.text()).toContain('预算加载失败')
    expect(view.text()).toContain('3%')
    expect(view.text()).toContain('试算')
    await view.setProps({ state: state(budget, false) })
    expect(view.text()).toContain('试算')
    expect(view.text()).not.toContain('3,880.00')
    await view.setProps({ state: state({ ...budget, scope_basis: 'recorded' }) })
    expect(view.text()).not.toContain('试算')
    expect(view.text()).toContain('剩余 3,880.00')
    await view.setProps({ state: state({ ...budget, scope_basis: 'unknown', total_amount: null, percentage: null }) })
    expect(view.text()).toContain('本月额度未记录')
    expect(view.text()).not.toContain('剩余')
    expect(view.find('[role="progressbar"]').exists()).toBe(false)
  } finally { view.unmount() }
})

it('按分区分刚好用完和超支，隐藏金额时同步隐藏图形及提醒', async () => {
  const budget: BudgetSummary = {
    total_amount: 10000, total_spent: 10000, percentage: 100, daily_available: 0,
    alert_threshold: 92, days_remaining: 1, over_budget_categories: [{ name: '交通', percentage: 0 }],
  }
  const state = (data: BudgetSummary, showAmounts = true) => createHomeReadModels({ budget: data, showAmounts }).budget
  const view = mount(BudgetWidget, { props: { state: state(budget), size: 'small' } })
  try {
    expect(view.text()).toContain('刚好用完')
    expect(view.text()).toContain('交通预算提醒')
    expect(view.text()).not.toContain('每天可用')
    expect(view.find('.is-near').exists()).toBe(false)
    const over: BudgetSummary = { ...budget, total_spent: 10000.01,
      over_budget_categories: [{ name: '交通', status: 'over', over_amount: 0.01, percentage: 0 }] }
    await view.setProps({ state: state(over) })
    expect(view.text()).toContain('超支 0.01')
    expect(view.text()).toContain('交通超支 ¥0.01')
    expect(view.find('.is-over').exists()).toBe(true)
    await view.setProps({ state: state(over, false) })
    expect(view.find('[role="progressbar"]').exists()).toBe(false)
    expect(view.text()).not.toMatch(/交通|%|0\.01|超支/)
    await view.setProps({ state: state({ ...budget, total_spent: 9100, percentage: 91 }) })
    expect(view.find('.is-near').exists()).toBe(false)
    await view.setProps({ state: state({ ...budget, total_spent: 9200, percentage: 92 }) })
    expect(view.find('.is-near').exists()).toBe(true)
  } finally { view.unmount() }
})
