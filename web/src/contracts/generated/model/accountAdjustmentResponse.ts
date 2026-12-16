import type { AccountAdjustment } from './accountAdjustment.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AccountAdjustmentResponse = SuccessEnvelope & {
  data: AccountAdjustment;
};
