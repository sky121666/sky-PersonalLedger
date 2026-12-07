import type { BudgetRevision } from './budgetRevision.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type BudgetRevisionResponse = SuccessEnvelope & {
  data: BudgetRevision;
};
