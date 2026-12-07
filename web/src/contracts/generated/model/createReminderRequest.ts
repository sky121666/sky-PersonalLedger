import type { CreateReminderRequestPrincipalSpendingMode } from './createReminderRequestPrincipalSpendingMode.ts';
import type { NullableId } from './nullableId.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface CreateReminderRequest {
  name?: string;
  account_id?: NullableId | null;
  loan_type?: string;
  /**
     * @minimum 1
     * @maximum 31
     */
  payment_day: number;
  /** @nullable */
  billing_day?: number | null;
  advance_days?: number;
  amount?: NullableMoney | null;
  principal?: NullableMoney | null;
  current_balance?: NullableMoney | null;
  /** @nullable */
  interest_rate?: number | null;
  total_interest?: NullableMoney | null;
  /** @nullable */
  start_date?: string | null;
  /** @nullable */
  target_date?: string | null;
  color?: string;
  remark?: string;
  /** Empty or empty JSON array only at creation. */
  evidence?: string;
  principal_spending_mode?: CreateReminderRequestPrincipalSpendingMode;
}
