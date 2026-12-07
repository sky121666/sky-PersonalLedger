import type { AccountListResponseData } from './accountListResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AccountListResponse = SuccessEnvelope & {
  data: AccountListResponseData;
};
