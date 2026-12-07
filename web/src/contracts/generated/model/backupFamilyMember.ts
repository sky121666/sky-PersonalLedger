import type { NullableDateTime } from './nullableDateTime.ts';

export interface BackupFamilyMember {
  id: string;
  user_id: number;
  name: string;
  relationship: string;
  avatar: string;
  color: string;
  sort_order: number;
  is_default: boolean;
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
}
