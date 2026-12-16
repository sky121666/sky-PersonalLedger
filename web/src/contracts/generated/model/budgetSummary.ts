import type { BudgetMonthMetadata } from './budgetMonthMetadata.ts';
import type { BudgetScopeBasis } from './budgetScopeBasis.ts';
import type { BudgetSummaryOverBudgetCategoriesItem } from './budgetSummaryOverBudgetCategoriesItem.ts';
import type { Money } from './money.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface BudgetSummary {
  total_amount: NullableMoney | null;
  total_spent: Money;
  /** @nullable */
  percentage: number | null;
  daily_available: NullableMoney | null;
  days_remaining: number;
  alert_threshold?: number;
  over_budget_categories: BudgetSummaryOverBudgetCategoriesItem[];
  scope_basis: BudgetScopeBasis;
  metadata: BudgetMonthMetadata;
}
