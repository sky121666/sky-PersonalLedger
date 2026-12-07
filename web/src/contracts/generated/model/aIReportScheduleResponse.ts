import type { AIReportScheduleSettings } from './aIReportScheduleSettings.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AIReportScheduleResponse = SuccessEnvelope & {
  data: AIReportScheduleSettings;
};
