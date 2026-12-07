import type { Money } from './money.ts';

export interface StatisticsOverview {
  income: Money;
  expense: Money;
  balance: Money;
  income_change: number;
  expense_change: number;
  daily_average: Money;
  transaction_count: number;
}
