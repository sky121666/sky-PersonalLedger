import type { DebtCapabilities } from './debtCapabilities.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type DebtCapabilitiesResponse = SuccessEnvelope & {
  data: DebtCapabilities;
};
