import { describe, expect, it } from 'vitest'
import type { BudgetSummary } from '@/modules/budgets'
import { createHomeReadModels } from './readModels'

describe('home budget allowance basis', () => {
  it('retains known spending without inventing an unknown allowance or ratio', () => {
    const budget = {
      total_amount: null, total_spent: 120, percentage: null, daily_available: null,
      days_remaining: 12, over_budget_categories: [], scope_basis: 'unknown',
    } as unknown as BudgetSummary
    expect(createHomeReadModels({ budget }).budget.data).toMatchObject({
      amount: null, spent: 120, remaining: null, percentage: null,
      allowanceState: 'unknown', displaySpent: '120.00', displayRemaining: '—',
    })
  })

  it('explains a stopped budget separately from one that has never been set', () => {
    const budget = {
      total_amount: null, total_spent: 120, percentage: null, daily_available: null,
      days_remaining: 12, over_budget_categories: [], scope_basis: 'inactive',
    } as unknown as BudgetSummary
    expect(createHomeReadModels({ budget }).budget.data?.allowanceState).toBe('inactive')
  })
})
