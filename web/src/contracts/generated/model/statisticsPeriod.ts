
export type StatisticsPeriod = typeof StatisticsPeriod[keyof typeof StatisticsPeriod];


export const StatisticsPeriod = {
  month: 'month',
  year: 'year',
  history: 'history',
} as const;
