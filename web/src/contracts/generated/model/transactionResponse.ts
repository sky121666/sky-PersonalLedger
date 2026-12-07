import type { SuccessEnvelope } from './successEnvelope.ts';
import type { Transaction } from './transaction.ts';

export type TransactionResponse = SuccessEnvelope & {
  data: Transaction;
};
