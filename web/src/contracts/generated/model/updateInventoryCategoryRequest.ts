import type { InventoryVersion } from './inventoryVersion.ts';
import type { ItemKind } from './itemKind.ts';
import type { NullableInventoryAppearance } from './nullableInventoryAppearance.ts';

export interface UpdateInventoryCategoryRequest {
  /**
     * @minLength 1
     * @maxLength 100
     */
  name: string;
  /** @nullable */
  parent_id?: string | null;
  kind: ItemKind;
  appearance?: NullableInventoryAppearance | null;
  /**
     * @minimum 0
     * @maximum 1000000
     */
  sort_order?: number;
  archived?: boolean;
  version: InventoryVersion;
}
