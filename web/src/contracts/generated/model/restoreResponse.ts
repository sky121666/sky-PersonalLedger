import type { RestoreResponseData } from './restoreResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type RestoreResponse = SuccessEnvelope & {
  data: RestoreResponseData;
};
