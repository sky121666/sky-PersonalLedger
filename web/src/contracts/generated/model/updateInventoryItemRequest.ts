import type { InventoryVersion } from './inventoryVersion.ts';
import type { NullableInventoryAppearance } from './nullableInventoryAppearance.ts';

export interface UpdateInventoryItemRequest {
  /**
     * @minLength 1
     * @maxLength 200
     */
  name: string;
  /** @maxLength 200 */
  spec?: string;
  /** @nullable */
  category_id?: string | null;
  appearance?: NullableInventoryAppearance | null;
  archived?: boolean;
  version: InventoryVersion;
}
