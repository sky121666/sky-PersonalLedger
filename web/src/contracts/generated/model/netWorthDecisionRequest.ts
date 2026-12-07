import type { HashRevision } from './hashRevision.ts';
import type { NetWorthDecision } from './netWorthDecision.ts';
import type { NetWorthSourceType } from './netWorthSourceType.ts';
import type { NetWorthTargetType } from './netWorthTargetType.ts';

/**
 * Omitted expected_revision is Go uint64 zero. Include/pending forbid nonempty represented_by fields; represented requires all three target fields. Service checks these relationships and stale hashes.
 */
export interface NetWorthDecisionRequest {
  source_type: NetWorthSourceType;
  /**
     * @minLength 1
     * @maxLength 36
     */
  source_id: string;
  source_revision: HashRevision;
  /** @minimum 0 */
  expected_revision?: number;
  decision: NetWorthDecision;
  represented_by_type?: NetWorthTargetType;
  /** @maxLength 36 */
  represented_by_id?: string;
  /** Empty when not represented; otherwise a 64-character target hash. */
  represented_by_revision?: string;
}
