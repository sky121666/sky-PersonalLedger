import type { AIReport } from './aIReport.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AIReportListResponse = SuccessEnvelope & {
  data: AIReport[];
};
