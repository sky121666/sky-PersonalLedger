import type { Lending } from './lending.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type LendingResponse = SuccessEnvelope & {
  data: Lending;
};
