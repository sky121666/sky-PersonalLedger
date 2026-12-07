import type { Money } from './money.ts';
import type { NullableDateTime } from './nullableDateTime.ts';
import type { NullableId } from './nullableId.ts';

export interface BackupTemplate {
  id: string;
  user_id: number;
  name: string;
  type: string;
  amount: Money;
  account_id: string;
  category_id: NullableId | null;
  remark: string;
  used_count: number;
  last_used_at: NullableDateTime | null;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
}
