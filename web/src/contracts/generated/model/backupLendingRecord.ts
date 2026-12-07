import type { Money } from './money.ts';
import type { NullableDateTime } from './nullableDateTime.ts';
import type { NullableId } from './nullableId.ts';

export interface BackupLendingRecord {
  id: string;
  lending_id: string;
  user_id: number;
  type: string;
  amount: Money;
  record_date: string;
  account_id: NullableId | null;
  transaction_id: NullableId | null;
  remark: string;
  evidence: string;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
}
