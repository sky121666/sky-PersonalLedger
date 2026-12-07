import type { Money } from './money.ts';

export interface TransactionImportRow {
  row: number;
  type: string;
  amount: Money;
  transaction_date: string;
  account: string;
  category?: string;
  valid: boolean;
  duplicate: boolean;
  errors?: string[];
  warnings?: string[];
}
