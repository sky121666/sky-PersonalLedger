import type { DebtPlan } from './debtPlan.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type DebtPlanListResponse = SuccessEnvelope & {
  data: DebtPlan[];
};
