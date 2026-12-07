import type { FamilyMemberSummary } from './familyMemberSummary.ts';
import type { Money } from './money.ts';
import type { StatisticsPeriod } from './statisticsPeriod.ts';

export interface FamilySummary {
  month: string;
  period: StatisticsPeriod;
  label: string;
  total_expense: Money;
  members: FamilyMemberSummary[];
}
