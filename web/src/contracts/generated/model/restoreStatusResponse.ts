import type { RestoreResult } from './restoreResult.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type RestoreStatusResponse = SuccessEnvelope & {
  data: RestoreResult;
};
