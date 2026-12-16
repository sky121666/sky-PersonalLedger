import type { SharedFamilyReport } from './sharedFamilyReport.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type SharedFamilyReportResponse = SuccessEnvelope & {
  data: SharedFamilyReport;
};
