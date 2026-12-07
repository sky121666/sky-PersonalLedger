import type { ErrorResponse } from './errorResponse.ts';
import type { RestoreResult } from './restoreResult.ts';

export type RestoreErrorResponse = ErrorResponse & {
  data?: RestoreResult;
};
