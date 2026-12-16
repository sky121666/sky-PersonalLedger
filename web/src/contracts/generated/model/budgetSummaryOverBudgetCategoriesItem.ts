import type { BudgetSummaryOverBudgetCategoriesItemStatus } from './budgetSummaryOverBudgetCategoriesItemStatus.ts';
import type { Money } from './money.ts';

export type BudgetSummaryOverBudgetCategoriesItem = {
  name: string;
  percentage: number;
  status?: BudgetSummaryOverBudgetCategoriesItemStatus;
  over_amount?: Money;
};
