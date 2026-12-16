import type { RecurringActionRequestAction } from './recurringActionRequestAction.ts';

export interface RecurringActionRequest {
  action: RecurringActionRequestAction;
  expected_revision: string;
}
