import type { Account } from './account.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AccountResponse = SuccessEnvelope & {
  data: Account;
};
