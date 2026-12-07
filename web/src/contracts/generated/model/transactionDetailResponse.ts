import type { SuccessEnvelope } from './successEnvelope.ts';
import type { TransactionDetail } from './transactionDetail.ts';

export type TransactionDetailResponse = SuccessEnvelope & {
  data: TransactionDetail;
};
