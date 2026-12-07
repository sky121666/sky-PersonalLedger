import type { Money } from './money.ts';
import type { NullableDateTime } from './nullableDateTime.ts';
import type { NullableId } from './nullableId.ts';

export interface BackupBudget {
  id: string;
  user_id: number;
  category_id: NullableId | null;
  member_id?: string;
  amount: Money;
  period: string;
  alert_threshold: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
}
