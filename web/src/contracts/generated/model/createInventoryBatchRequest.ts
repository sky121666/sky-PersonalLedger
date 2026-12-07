import type { InventoryRequestId } from './inventoryRequestId.ts';
import type { StockStatus } from './stockStatus.ts';

export interface CreateInventoryBatchRequest {
  /** @maxLength 100 */
  location?: string;
  status: StockStatus;
  /** @pattern ^(|\d{4}-\d{2}-\d{2})$ */
  expires_on?: string;
  request_id: InventoryRequestId;
}
