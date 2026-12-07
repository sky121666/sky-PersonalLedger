import type { NullableDateTime } from './nullableDateTime.ts';

export interface BackupCategory {
  id: string;
  user_id: number;
  name: string;
  type: string;
  icon: string;
  color: string;
  is_system: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
}
