import type { FamilyReportPass } from './familyReportPass.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type FamilyReportPassResponse = SuccessEnvelope & {
  data: FamilyReportPass;
};
