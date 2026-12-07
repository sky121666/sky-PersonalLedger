import type { RestoreState } from './restoreState.ts';

export interface RestoreResult {
  operation_id: string;
  state: RestoreState;
  /** @nullable */
  warnings?: string[] | null;
}
