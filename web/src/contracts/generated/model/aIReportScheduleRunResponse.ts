import type { AIReportScheduleRunResponseData } from './aIReportScheduleRunResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AIReportScheduleRunResponse = SuccessEnvelope & {
  data: AIReportScheduleRunResponseData;
};
