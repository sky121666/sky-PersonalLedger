import type { InventoryVersion } from './inventoryVersion.ts';
import type { StockStatus } from './stockStatus.ts';

export interface UpdateInventoryBatchRequest {
  /** @maxLength 100 */
  location?: string;
  status: StockStatus;
  /** @pattern ^(|\d{4}-\d{2}-\d{2})$ */
  expires_on?: string;
  version: InventoryVersion;
}
