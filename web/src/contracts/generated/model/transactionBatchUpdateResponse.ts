import type { SuccessEnvelope } from './successEnvelope.ts';
import type { TransactionBatchUpdate } from './transactionBatchUpdate.ts';

export type TransactionBatchUpdateResponse = SuccessEnvelope & {
  data: TransactionBatchUpdate;
};
