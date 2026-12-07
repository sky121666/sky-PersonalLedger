import type { ApiTokenListResponseData } from './apiTokenListResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type ApiTokenListResponse = SuccessEnvelope & {
  data: ApiTokenListResponseData;
};
