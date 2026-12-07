import type { CreateLendingRequestType } from './createLendingRequestType.ts';
import type { IdempotencyKey } from './idempotencyKey.ts';
import type { NullableId } from './nullableId.ts';
import type { PositiveMoney } from './positiveMoney.ts';

export interface CreateLendingRequest {
  idempotency_key: IdempotencyKey;
  type: CreateLendingRequestType;
  /** @minLength 1 */
  contact_name: string;
  contact_phone?: string;
  contact_remark?: string;
  principal: PositiveMoney;
  /** @nullable */
  interest_rate?: number | null;
  /** @minLength 1 */
  lend_date: string;
  /** @nullable */
  due_date?: string | null;
  account_id?: NullableId | null;
  remark?: string;
  evidence?: string;
  create_transaction?: boolean;
}
