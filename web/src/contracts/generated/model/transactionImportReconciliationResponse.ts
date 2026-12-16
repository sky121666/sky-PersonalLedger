import type { SuccessEnvelope } from './successEnvelope.ts';
import type { TransactionImportReconciliation } from './transactionImportReconciliation.ts';

export type TransactionImportReconciliationResponse = SuccessEnvelope & {
  data: TransactionImportReconciliation;
};
