import type { Money } from './money.ts';
import type { NullableId } from './nullableId.ts';

export interface DebtOperation {
  id: string;
  user_id: number;
  kind: string;
  account_id: NullableId | null;
  standalone_plan_id: NullableId | null;
  source_account_id: NullableId | null;
  source_kind: string;
  amount: Money;
  unplanned_payment: Money;
  unapplied_amount: Money;
  payment_id: NullableId | null;
  source_transaction_id: NullableId | null;
  reversal_of: NullableId | null;
  reversed_by: NullableId | null;
  /** @nullable */
  request_key_hash: string | null;
  request_hash: string;
  occurred_at: string;
  created_at: string;
}
