import type { CreateTransactionRequest } from './createTransactionRequest.ts';

/**
 * Full transaction update with optimistic confirmation. Existing attachment references may be retained; new attachments use the separate attachment endpoint.
 */
export type UpdateTransactionRequest = CreateTransactionRequest & {
  /** @minLength 1 */
  expected_revision: string;
};
