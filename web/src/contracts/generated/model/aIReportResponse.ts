import type { AIReport } from './aIReport.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AIReportResponse = SuccessEnvelope & {
  data: AIReport;
};
