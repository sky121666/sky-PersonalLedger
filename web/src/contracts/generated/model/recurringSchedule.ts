import type { RecurringRule } from './recurringRule.ts';

export interface RecurringSchedule {
  list: RecurringRule[];
  today: string;
}
