import type { Reminder } from './reminder.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type ReminderResponse = SuccessEnvelope & {
  data: Reminder;
};
