import type { Money } from './money.ts';
import type { NullableDateTime } from './nullableDateTime.ts';
import type { NullableId } from './nullableId.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface BackupReminder {
  id: string;
  user_id: number;
  name: string;
  account_id: NullableId | null;
  loan_type: string;
  payment_day: number;
  /** @nullable */
  billing_day: number | null;
  advance_days: number;
  amount: NullableMoney | null;
  principal: NullableMoney | null;
  current_balance: NullableMoney | null;
  /** @nullable */
  interest_rate: number | null;
  total_interest: NullableMoney | null;
  total_paid: Money;
  interest_paid: Money;
  start_date: NullableDateTime | null;
  target_date: NullableDateTime | null;
  paid_off_at: NullableDateTime | null;
  color: string;
  remark: string;
  is_enabled: boolean;
  last_notified_at: NullableDateTime | null;
  evidence: string;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
  principal_spending_mode?: string;
}
