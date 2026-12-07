import type { HashRevision } from './hashRevision.ts';

export interface BackupNetWorthDecision {
  id: string;
  user_id: number;
  source_type: string;
  source_id: string;
  /** @minimum 0 */
  revision: number;
  source_revision: HashRevision;
  decision: string;
  represented_by_type: string;
  represented_by_id: string;
  represented_by_revision: string;
  created_at: string;
}
