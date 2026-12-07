import type { DebtOperationDetails } from './debtOperationDetails.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type DebtOperationDetailsResponse = SuccessEnvelope & {
  data: DebtOperationDetails;
};
