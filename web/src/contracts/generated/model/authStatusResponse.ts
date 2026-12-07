import type { AuthStatusResponseData } from './authStatusResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AuthStatusResponse = SuccessEnvelope & {
  data: AuthStatusResponseData;
};
