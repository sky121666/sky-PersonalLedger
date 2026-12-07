import type { FamilyStatisticsMember } from './familyStatisticsMember.ts';
import type { Money } from './money.ts';
import type { StatisticsPeriod } from './statisticsPeriod.ts';

export interface FamilyStatistics {
  month: string;
  period: StatisticsPeriod;
  label: string;
  total_expense: Money;
  members: FamilyStatisticsMember[];
}
