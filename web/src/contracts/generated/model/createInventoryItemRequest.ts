import type { InventoryBatchInput } from './inventoryBatchInput.ts';
import type { InventoryRequestId } from './inventoryRequestId.ts';
import type { NullableInventoryAppearance } from './nullableInventoryAppearance.ts';

export interface CreateInventoryItemRequest {
  /**
     * @minLength 1
     * @maxLength 200
     */
  name: string;
  /** @maxLength 200 */
  spec?: string;
  /** @nullable */
  category_id?: string | null;
  need_restock?: boolean;
  appearance?: NullableInventoryAppearance | null;
  batch: InventoryBatchInput;
  request_id: InventoryRequestId;
  /** @maxLength 64 */
  barcode?: string;
}
