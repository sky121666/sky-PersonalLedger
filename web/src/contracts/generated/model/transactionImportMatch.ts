import type { Money } from './money.ts';

export interface TransactionImportMatch {
  /**
     * @minLength 1
     * @maxLength 36
     */
  id: string;
  account: string;
  amount: Money;
  transaction_date: string;
  remark: string;
  linkable: boolean;
}
