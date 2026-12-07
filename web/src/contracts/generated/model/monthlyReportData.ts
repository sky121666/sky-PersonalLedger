import type { Money } from './money.ts';

export interface MonthlyReportData {
  month: string;
  income: Money;
  expense: Money;
  balance: Money;
}
