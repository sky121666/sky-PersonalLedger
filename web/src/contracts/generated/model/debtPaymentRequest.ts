import type { DebtPaymentPart } from './debtPaymentPart.ts';
import type { DebtPaymentRequestSourceKind } from './debtPaymentRequestSourceKind.ts';
import type { IdempotencyKey } from './idempotencyKey.ts';
import type { NonnegativeMoney } from './nonnegativeMoney.ts';
import type { NullableId } from './nullableId.ts';
import type { PositiveMoney } from './positiveMoney.ts';

export interface DebtPaymentRequest {
  account_id?: NullableId | null;
  standalone_plan_id?: NullableId | null;
  source_kind: DebtPaymentRequestSourceKind;
  source_account_id?: NullableId | null;
  amount: PositiveMoney;
  /** @nullable */
  allocations?: DebtPaymentPart[] | null;
  unplanned_amount?: NonnegativeMoney;
  unapplied_amount?: NonnegativeMoney;
  occurred_at?: string;
  idempotency_key: IdempotencyKey;
}
