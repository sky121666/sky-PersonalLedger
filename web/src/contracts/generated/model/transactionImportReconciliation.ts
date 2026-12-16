import type { TransactionImportReviewRow } from './transactionImportReviewRow.ts';

export interface TransactionImportReconciliation {
  /**
     * @minLength 1
     * @maxLength 36
     */
  id: string;
  revision: string;
  /** @minimum 0 */
  offset: number;
  /** @minimum 0 */
  total: number;
  /** @minimum 0 */
  review_rows: number;
  /** @minimum 0 */
  duplicate_rows: number;
  /** @minimum 0 */
  new_rows: number;
  /** @minimum 0 */
  invalid_rows: number;
  rows: TransactionImportReviewRow[];
}
