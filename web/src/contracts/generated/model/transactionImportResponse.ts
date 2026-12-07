import type { SuccessEnvelope } from './successEnvelope.ts';
import type { TransactionImportPreview } from './transactionImportPreview.ts';

export type TransactionImportResponse = SuccessEnvelope & {
  data: TransactionImportPreview;
};
