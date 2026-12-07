import type { Money } from './money.ts';

export interface AssetTrendItem {
  month: string;
  total_assets: Money;
  total_debts: Money;
  net_worth: Money;
  month_income: Money;
  month_expense: Money;
}
