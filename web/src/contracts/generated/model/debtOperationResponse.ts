import type { DebtOperation } from './debtOperation.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type DebtOperationResponse = SuccessEnvelope & {
  data: DebtOperation;
};
