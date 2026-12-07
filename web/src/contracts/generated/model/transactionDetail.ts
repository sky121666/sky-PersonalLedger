import type { Transaction } from './transaction.ts';

export type TransactionDetail = Transaction & {
  /** @minLength 1 */
  edit_version: string;
};
