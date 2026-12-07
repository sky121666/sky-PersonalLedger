import type { Transaction } from './transaction.ts';
import type { TransactionSummary } from './transactionSummary.ts';

export type TransactionListResponseData = {
  list: Transaction[];
  total: number;
  page: number;
  page_size: number;
  summary?: TransactionSummary;
};
