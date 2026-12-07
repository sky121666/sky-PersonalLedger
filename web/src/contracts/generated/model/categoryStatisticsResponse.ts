import type { CategoryStatistics } from './categoryStatistics.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type CategoryStatisticsResponse = SuccessEnvelope & {
  data: CategoryStatistics;
};
