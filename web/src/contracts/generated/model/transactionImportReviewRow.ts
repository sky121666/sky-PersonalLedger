import type { Money } from './money.ts';
import type { TransactionImportMatch } from './transactionImportMatch.ts';
import type { TransactionImportReviewRowState } from './transactionImportReviewRowState.ts';

export interface TransactionImportReviewRow {
  /** @minimum 1 */
  row: number;
  type: string;
  account: string;
  amount: Money;
  transaction_date: string;
  remark: string;
  state: TransactionImportReviewRowState;
  matches: TransactionImportMatch[];
}
