import type { Money } from './money.ts';
import type { NullableDateTime } from './nullableDateTime.ts';
import type { NullableId } from './nullableId.ts';

export interface BackupLending {
  id: string;
  user_id: number;
  type: string;
  contact_name: string;
  contact_phone: string;
  contact_remark: string;
  principal: Money;
  /** @nullable */
  interest_rate: number | null;
  current_balance: Money;
  total_repaid: Money;
  lend_date: string;
  due_date: NullableDateTime | null;
  settled_at: NullableDateTime | null;
  account_id: NullableId | null;
  remark: string;
  evidence: string;
  is_settled: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
}
