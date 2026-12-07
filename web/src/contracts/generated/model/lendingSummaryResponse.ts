import type { LendingSummary } from './lendingSummary.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type LendingSummaryResponse = SuccessEnvelope & {
  data: LendingSummary;
};
