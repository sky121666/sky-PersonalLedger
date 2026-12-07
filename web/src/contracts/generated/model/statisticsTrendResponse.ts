import type { StatisticsTrend } from './statisticsTrend.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type StatisticsTrendResponse = SuccessEnvelope & {
  data: StatisticsTrend;
};
