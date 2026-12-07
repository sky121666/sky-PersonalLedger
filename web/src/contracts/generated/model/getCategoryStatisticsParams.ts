import type { StatisticsMonthParameter } from './statisticsMonthParameter.ts';
import type { StatisticsRangeParameter } from './statisticsRangeParameter.ts';

export type GetCategoryStatisticsParams = {
  /** Anchor YYYY-MM in server local time; omission/whitespace uses current month. */
  month?: StatisticsMonthParameter;
  /** year uses anchor calendar year; history/past ends before anchor year; omission/unrecognized values fall back to month. Consumption scope excludes system/debt-principal/lending flows and uses spending_amount for version-one expenses. */
  period?: StatisticsRangeParameter;
  /** Omission defaults to expense. Current handler forwards other strings to the repository. */
  type?: string;
};
