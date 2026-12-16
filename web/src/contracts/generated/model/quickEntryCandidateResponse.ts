import type { QuickEntryCandidate } from './quickEntryCandidate.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type QuickEntryCandidateResponse = SuccessEnvelope & {
  data: QuickEntryCandidate;
};
