import type { FamilyStatistics } from './familyStatistics.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type FamilyStatisticsResponse = SuccessEnvelope & {
  data: FamilyStatistics;
};
