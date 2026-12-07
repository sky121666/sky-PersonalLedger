import type { NetWorthSnapshot } from './netWorthSnapshot.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type NetWorthResponse = SuccessEnvelope & {
  data: NetWorthSnapshot;
};
