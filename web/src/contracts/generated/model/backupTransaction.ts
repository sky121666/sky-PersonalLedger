import type { Money } from './money.ts';
import type { NullableDateTime } from './nullableDateTime.ts';
import type { NullableId } from './nullableId.ts';
import type { NullableMoney } from './nullableMoney.ts';

/**
 * Current exporters produce versions 2.8..2.11. import_fingerprint is explicit nullable retry evidence. Version 2.10/2.11 also emit all four spending fields, including nullable spending_amount and empty legacy modes. Associations never enter archive rows.
 */
export interface BackupTransaction {
  debt_operation_id?: string;
  id: string;
  user_id: number;
  account_id: string;
  category_id: NullableId | null;
  type: string;
  amount: Money;
  principal_amount?: Money;
  interest_amount?: Money;
  transaction_date: string;
  remark: string;
  images: string;
  tags: string;
  to_account_id: NullableId | null;
  member_id?: string;
  paid_by_member_id?: string;
  source: string;
  reminder_id?: string;
  lending_id?: string;
  recurring_id?: string;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
  /** @nullable */
  import_fingerprint: string | null;
  spending_policy_version?: number;
  spending_amount?: NullableMoney | null;
  principal_spending_mode?: string;
  interest_spending_mode?: string;
}
