import type { HashRevision } from './hashRevision.ts';
import type { Money } from './money.ts';
import type { NetWorthTargetSide } from './netWorthTargetSide.ts';
import type { NetWorthTargetType } from './netWorthTargetType.ts';

export interface NetWorthTarget {
  source_type: NetWorthTargetType;
  source_id: string;
  title: string;
  side: NetWorthTargetSide;
  amount: Money;
  revision: HashRevision;
}
