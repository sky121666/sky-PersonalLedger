import type { TransactionType } from './transactionType.ts';

export type ExportTransactionsCsvParams = {
  start_date?: string;
  end_date?: string;
  type?: TransactionType;
  account_id?: string;
};
