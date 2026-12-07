import type { HashRevision } from './hashRevision.ts';
import type { NetWorthCandidateSide } from './netWorthCandidateSide.ts';
import type { NetWorthDecision } from './netWorthDecision.ts';
import type { NetWorthSourceType } from './netWorthSourceType.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface NetWorthCandidate {
  source_type: NetWorthSourceType;
  source_id: string;
  source_revision: HashRevision;
  /** @minimum 0 */
  decision_revision: number;
  title: string;
  side: NetWorthCandidateSide;
  amount: NullableMoney | null;
  deleted: boolean;
  can_include: boolean;
  decision: NetWorthDecision;
  pending_reason?: string;
  represented_by_type?: string;
  represented_by_id?: string;
  representation_revision?: HashRevision;
}
