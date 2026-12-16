import type { StockStatus } from './stockStatus.ts';

export interface InventoryBatchInput {
  /** @maxLength 100 */
  location?: string;
  status: StockStatus;
  /** @pattern ^(|\d{4}-\d{2}-\d{2})$ */
  expires_on?: string;
  /**
     * @maximum 1000000
     * @exclusiveMinimum 0
     * @nullable
     */
  quantity?: number | null;
  /** @maxLength 20 */
  unit?: string;
  /** @pattern ^(|\d{4}-\d{2}-\d{2})$ */
  opened_on?: string;
}
