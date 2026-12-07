import type { NullableId } from './nullableId.ts';
import type { PositiveMoney } from './positiveMoney.ts';

export interface RecordLendingRepaymentRequest {
  /** @maxLength 128 */
  idempotency_key?: string;
  amount: PositiveMoney;
  /** @minLength 1 */
  record_date: string;
  account_id?: NullableId | null;
  remark?: string;
  evidence?: string;
  create_transaction?: boolean;
}
