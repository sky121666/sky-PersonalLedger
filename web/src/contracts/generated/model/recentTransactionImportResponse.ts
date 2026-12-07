import type { SuccessEnvelope } from './successEnvelope.ts';
import type { TransactionImportPreview } from './transactionImportPreview.ts';

export type RecentTransactionImportResponse = SuccessEnvelope & ({
  data: TransactionImportPreview | null;
});
