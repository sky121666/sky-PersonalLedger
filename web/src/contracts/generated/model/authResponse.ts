import type { AuthTokens } from './authTokens.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AuthResponse = SuccessEnvelope & {
  data: AuthTokens;
};
