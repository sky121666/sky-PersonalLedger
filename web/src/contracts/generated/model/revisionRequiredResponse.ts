import type { ErrorResponse } from './errorResponse.ts';

/**
 * 42801: expected_revision is missing; reload the transaction before editing or deleting.
 */
export type RevisionRequiredResponse = ErrorResponse;
