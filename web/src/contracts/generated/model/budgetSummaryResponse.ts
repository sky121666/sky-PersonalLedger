import type { BudgetSummary } from './budgetSummary.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type BudgetSummaryResponse = SuccessEnvelope & {
  data: BudgetSummary;
};
