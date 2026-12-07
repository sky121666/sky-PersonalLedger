import type { SuccessEnvelope } from './successEnvelope.ts';
import type { YearlyReport } from './yearlyReport.ts';

export type YearlyReportResponse = SuccessEnvelope & {
  data: YearlyReport;
};
