import type { IdempotencyKey } from './idempotencyKey.ts';

export interface DebtReverseRequest {
  idempotency_key: IdempotencyKey;
}
