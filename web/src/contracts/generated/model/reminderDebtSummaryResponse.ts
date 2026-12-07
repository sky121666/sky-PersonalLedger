import type { ReminderDebtSummary } from './reminderDebtSummary.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type ReminderDebtSummaryResponse = SuccessEnvelope & {
  data: ReminderDebtSummary;
};
