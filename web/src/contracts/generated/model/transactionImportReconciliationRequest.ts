import type { TransactionImportDecision } from './transactionImportDecision.ts';

export interface TransactionImportReconciliationRequest {
  revision: string;
  /** @maxItems 10000 */
  decisions: TransactionImportDecision[];
}
