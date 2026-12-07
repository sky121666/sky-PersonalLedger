import type { Reminder } from './reminder.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type ReminderListResponse = SuccessEnvelope & {
  data: Reminder[];
};
