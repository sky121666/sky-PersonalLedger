import type { RecurringSchedule } from './recurringSchedule.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type RecurringScheduleResponse = SuccessEnvelope & {
  data: RecurringSchedule;
};
