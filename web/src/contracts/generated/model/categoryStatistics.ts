import type { CategoryStatisticsItem } from './categoryStatisticsItem.ts';
import type { Money } from './money.ts';

export interface CategoryStatistics {
  total: Money;
  items: CategoryStatisticsItem[];
}
