import type { StatisticsPeriod } from './statisticsPeriod.ts';

export type GetFamilyStatisticsParams = {
  month?: string;
  period?: StatisticsPeriod;
};
