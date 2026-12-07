import type { BatchDeleteTransactionsRequestExpectedRevisions } from './batchDeleteTransactionsRequestExpectedRevisions.ts';

export interface BatchDeleteTransactionsRequest {
  /** @minItems 1 */
  ids: string[];
  expected_revisions: BatchDeleteTransactionsRequestExpectedRevisions;
}
