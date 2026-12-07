import type { Money } from './money.ts';
import type { StatisticsTrendItem } from './statisticsTrendItem.ts';

export interface StatisticsTrend {
  items: StatisticsTrendItem[];
  total_income: Money;
  total_expense: Money;
}
