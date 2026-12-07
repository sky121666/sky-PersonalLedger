import type { SuccessEnvelope } from './successEnvelope.ts';
import type { TransactionListResponseData } from './transactionListResponseData.ts';

export type TransactionListResponse = SuccessEnvelope & {
  data: TransactionListResponseData;
};
