import type { NullableDateTime } from './nullableDateTime.ts';

export interface BackupTag {
  id: string;
  user_id: number;
  name: string;
  color: string;
  icon: string;
  is_system: boolean;
  used_count: number;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
}
