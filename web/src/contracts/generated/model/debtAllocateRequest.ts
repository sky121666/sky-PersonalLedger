import type { DebtPaymentPart } from './debtPaymentPart.ts';
import type { IdempotencyKey } from './idempotencyKey.ts';
import type { NonnegativeMoney } from './nonnegativeMoney.ts';

export interface DebtAllocateRequest {
  /** @nullable */
  allocations?: DebtPaymentPart[] | null;
  unplanned_amount?: NonnegativeMoney;
  replace_operation_id?: string;
  idempotency_key: IdempotencyKey;
}
