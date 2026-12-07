import type { StatisticsOverview } from './statisticsOverview.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type StatisticsOverviewResponse = SuccessEnvelope & {
  data: StatisticsOverview;
};
