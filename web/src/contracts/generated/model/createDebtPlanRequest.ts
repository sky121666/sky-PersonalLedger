import type { CreateDebtPlanRequestScope } from './createDebtPlanRequestScope.ts';
import type { IdempotencyKey } from './idempotencyKey.ts';
import type { NonnegativeMoney } from './nonnegativeMoney.ts';
import type { NullableId } from './nullableId.ts';

export interface CreateDebtPlanRequest {
  /**
     * @minLength 1
     * @maxLength 100
     */
  name: string;
  scope: CreateDebtPlanRequestScope;
  account_id?: NullableId | null;
  original_principal?: NonnegativeMoney;
  opening_principal?: NonnegativeMoney;
  booked_interest?: NonnegativeMoney;
  /**
     * @minimum 0
     * @nullable
     */
  estimated_interest?: number | null;
  idempotency_key: IdempotencyKey;
}
