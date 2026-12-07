import type { AccountLogListResponseData } from './accountLogListResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AccountLogListResponse = SuccessEnvelope & {
  data: AccountLogListResponseData;
};
