import type { IdempotencyKey } from './idempotencyKey.ts';
import type { PositiveMoney } from './positiveMoney.ts';

export interface DebtInterestRequest {
  amount: PositiveMoney;
  occurred_at?: string;
  idempotency_key: IdempotencyKey;
}
