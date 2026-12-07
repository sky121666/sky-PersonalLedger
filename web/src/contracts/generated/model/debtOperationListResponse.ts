import type { DebtOperation } from './debtOperation.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type DebtOperationListResponse = SuccessEnvelope & {
  data: DebtOperation[];
};
