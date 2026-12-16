import type { RecurringRule } from './recurringRule.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type RecurringRuleResponse = SuccessEnvelope & {
  data: RecurringRule;
};
