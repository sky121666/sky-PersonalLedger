import type { ErrorResponse } from './errorResponse.ts';
import type { TransactionImportPreview } from './transactionImportPreview.ts';

export type TransactionImportErrorResponse = ErrorResponse & ({
  data?: TransactionImportPreview | null;
});
