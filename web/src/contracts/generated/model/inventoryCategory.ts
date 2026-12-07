import type { ItemKind } from './itemKind.ts';
import type { NullableId } from './nullableId.ts';
import type { NullableInventoryAppearance } from './nullableInventoryAppearance.ts';

export interface InventoryCategory {
  id: string;
  name: string;
  parent_id: NullableId | null;
  kind: ItemKind;
  appearance: NullableInventoryAppearance | null;
  sort_order: number;
  archived: boolean;
  version: number;
}
