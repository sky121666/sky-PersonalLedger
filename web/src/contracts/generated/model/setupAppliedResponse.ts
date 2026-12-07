import type { SetupAppliedResponseData } from './setupAppliedResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type SetupAppliedResponse = SuccessEnvelope & {
  data: SetupAppliedResponseData;
};
