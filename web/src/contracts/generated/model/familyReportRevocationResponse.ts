import type { FamilyReportRevocation } from './familyReportRevocation.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type FamilyReportRevocationResponse = SuccessEnvelope & {
  data: FamilyReportRevocation;
};
