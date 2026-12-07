import type { BudgetListResponseData } from './budgetListResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type BudgetListResponse = SuccessEnvelope & {
  data: BudgetListResponseData;
};
