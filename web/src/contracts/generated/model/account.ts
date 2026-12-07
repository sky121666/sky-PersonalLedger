import type { AccountType } from './accountType.ts';
import type { DebtTrackingMode } from './debtTrackingMode.ts';
import type { Money } from './money.ts';
import type { NullableDateTime } from './nullableDateTime.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface Account {
  id: string;
  user_id: number;
  name: string;
  type: AccountType;
  icon: string;
  color: string;
  initial_balance: Money;
  current_balance: Money;
  /** @nullable */
  payment_day: number | null;
  /** @nullable */
  billing_day: number | null;
  credit_limit: NullableMoney | null;
  /** @nullable */
  interest_rate: number | null;
  total_paid: Money;
  start_date: NullableDateTime | null;
  target_date: NullableDateTime | null;
  paid_off_at: NullableDateTime | null;
  remark: string;
  is_archived: boolean;
  sort_order: number;
  debt_tracking_mode: DebtTrackingMode;
  unplanned_debt: Money;
  unapplied_payment: Money;
  debt_unclassified: Money;
  created_at: string;
  updated_at: string;
}
