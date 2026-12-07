import type { ErrorResponse } from './errorResponse.ts';

/**
 * Revision or related financial state conflict. Read code/message; do not retry the mutation blindly.
 */
export type RevisionConflictResponse = ErrorResponse;
