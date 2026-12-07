import type { Money } from './money.ts';

export interface CategoryStatisticsItem {
  category_id: string;
  category_name: string;
  icon: string;
  color: string;
  amount: Money;
  percentage: number;
  count: number;
}
