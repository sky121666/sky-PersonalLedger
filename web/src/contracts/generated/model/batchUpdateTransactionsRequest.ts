import type { BatchUpdateTransactionsRequestItemsItem } from './batchUpdateTransactionsRequestItemsItem.ts';

export interface BatchUpdateTransactionsRequest {
  /**
     * @minItems 1
     * @maxItems 100
     */
  items: BatchUpdateTransactionsRequestItemsItem[];
  /**
     * @minLength 1
     * @maxLength 36
     */
  category_id?: string;
  /**
     * @minLength 1
     * @maxLength 36
     */
  account_id?: string;
  /**
     * @items.minLength 1
     * @items.maxLength 50
     */
  tags?: string[];
}
