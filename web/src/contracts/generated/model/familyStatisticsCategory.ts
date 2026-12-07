import type { Money } from './money.ts';

export interface FamilyStatisticsCategory {
  category_id: string;
  name: string;
  color: string;
  amount: Money;
  count: number;
}
