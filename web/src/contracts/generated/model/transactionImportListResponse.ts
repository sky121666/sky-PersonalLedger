import type { SuccessEnvelope } from './successEnvelope.ts';
import type { TransactionImportListResponseData } from './transactionImportListResponseData.ts';

export type TransactionImportListResponse = SuccessEnvelope & {
  data: TransactionImportListResponseData;
};
