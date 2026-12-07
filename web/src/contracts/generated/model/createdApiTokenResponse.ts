import type { CreatedApiToken } from './createdApiToken.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type CreatedApiTokenResponse = SuccessEnvelope & {
  data: CreatedApiToken;
};
