import type { SuccessEnvelope } from './successEnvelope.ts';

export type EmptyResponse = SuccessEnvelope & {
  /** @nullable */
  data?: null;
};
