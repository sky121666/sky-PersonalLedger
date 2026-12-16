import type { NullableId } from './nullableId.ts';
import type { NullableInventoryAppearance } from './nullableInventoryAppearance.ts';

export interface BackupInventoryItem {
  id: string;
  user_id: number;
  name: string;
  spec: string;
  category_id: NullableId | null;
  need_restock?: boolean;
  appearance: NullableInventoryAppearance | null;
  archived: boolean;
  /** @minimum 0 */
  version: number;
  created_at: string;
  updated_at: string;
  barcode?: string;
}
