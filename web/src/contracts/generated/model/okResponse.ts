import type { OkResponseData } from './okResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type OkResponse = SuccessEnvelope & {
  data: OkResponseData;
};
