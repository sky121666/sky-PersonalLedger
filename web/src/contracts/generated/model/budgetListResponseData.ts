import type { BudgetItem } from './budgetItem.ts';
import type { BudgetMonthMetadata } from './budgetMonthMetadata.ts';

export type BudgetListResponseData = {
  total_budget: BudgetItem | null;
  category_budgets: BudgetItem[];
  member_budgets: BudgetItem[];
  metadata: BudgetMonthMetadata;
};
