import type { Budget } from './api'

export function budgetAllowanceKnown(budget: Pick<Budget, 'amount' | 'scope_basis' | 'is_active'>) {
  return budget.scope_basis !== 'unknown' && budget.scope_basis !== 'inactive'
    && budget.is_active !== false && budget.amount !== null && Number.isFinite(budget.amount)
}

export function activeBudgetMonitors(budgets: Budget[]) {
  return budgets.filter(budget => budget.scope_basis !== 'inactive'
    && (budget.scope_basis === 'unknown' || budget.is_active !== false))
}

// A member total covers its category monitors even when its allowance is unknown.
// Stopping that total releases the category monitors; it does not stop them too.
export function memberBudgetCoverage(budgets: Budget[]) {
  const active = activeBudgetMonitors(budgets)
  const totalMembers = new Set(active.filter(budget => !budget.category_id).map(budget => budget.member_id))
  const effective = active.filter(budget => !budget.category_id || !totalMembers.has(budget.member_id))
  const unknownCount = effective.filter(budget => !budgetAllowanceKnown(budget)).length
  const trialCount = effective.filter(budget => budget.scope_basis === 'current_settings_trial').length
  const knownAmount = effective.filter(budgetAllowanceKnown).reduce((sum, budget) => sum + Math.round(Number(budget.amount) * 100), 0) / 100
  const spent = effective.reduce((sum, budget) => sum + Math.round(Number(budget.spent || 0) * 100), 0) / 100
  const amount = unknownCount ? null : knownAmount
  return {
    amount, knownAmount, spent, unknownCount, trialCount,
    remaining: amount === null ? null : amount - spent,
    percentage: amount === null ? null : amount > 0 ? Math.round(spent / amount * 100) : 0,
  }
}
