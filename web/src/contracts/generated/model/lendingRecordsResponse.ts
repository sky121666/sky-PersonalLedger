import type { LendingRecord } from './lendingRecord.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type LendingRecordsResponse = SuccessEnvelope & {
  data: LendingRecord[];
};
