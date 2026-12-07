import type { FamilySummary } from './familySummary.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type FamilySummaryResponse = SuccessEnvelope & {
  data: FamilySummary;
};
