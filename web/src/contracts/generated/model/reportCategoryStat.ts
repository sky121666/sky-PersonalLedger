import type { Money } from './money.ts';

export interface ReportCategoryStat {
  category_id: string;
  category_name: string;
  category_icon: string;
  amount: Money;
  percentage: number;
  count: number;
}
