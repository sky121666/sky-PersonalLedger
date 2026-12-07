import type { NullableId } from './nullableId.ts';
import type { NullableInventoryAppearance } from './nullableInventoryAppearance.ts';

export interface BackupInventoryCategory {
  id: string;
  user_id: number;
  name: string;
  parent_id: NullableId | null;
  kind: string;
  appearance: NullableInventoryAppearance | null;
  sort_order: number;
  archived: boolean;
  /** @minimum 0 */
  version: number;
}
