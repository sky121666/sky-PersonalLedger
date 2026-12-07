import type { DebtPlan } from './debtPlan.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type DebtPlanResponse = SuccessEnvelope & {
  data: DebtPlan;
};
