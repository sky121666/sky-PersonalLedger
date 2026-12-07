import type { Money } from './money.ts';

export interface StatisticsTrendItem {
  /** YYYY-MM-DD / YYYY-MM / YYYY depending on selected period. */
  date: string;
  income: Money;
  expense: Money;
  balance: Money;
}
