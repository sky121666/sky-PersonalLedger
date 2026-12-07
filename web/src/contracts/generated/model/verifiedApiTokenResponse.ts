import type { SuccessEnvelope } from './successEnvelope.ts';
import type { VerifiedApiTokenResponseData } from './verifiedApiTokenResponseData.ts';

export type VerifiedApiTokenResponse = SuccessEnvelope & {
  data: VerifiedApiTokenResponseData;
};
