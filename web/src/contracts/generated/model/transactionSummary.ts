import type { Money } from './money.ts';

export interface TransactionSummary {
  income: Money;
  expense: Money;
  net: Money;
}
