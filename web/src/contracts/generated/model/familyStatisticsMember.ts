import type { FamilyMemberSummary } from './familyMemberSummary.ts';
import type { FamilyStatisticsCategory } from './familyStatisticsCategory.ts';

export type FamilyStatisticsMember = FamilyMemberSummary & {
  categories: FamilyStatisticsCategory[];
};
