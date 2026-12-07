import type { NullableId } from './nullableId.ts';
import type { TransactionType } from './transactionType.ts';

export interface CreateTransactionRequest {
  type: TransactionType;
  /** @exclusiveMinimum 0 */
  amount: number;
  /** @minLength 1 */
  account_id: string;
  to_account_id?: NullableId | null;
  category_id?: NullableId | null;
  /** Local YYYY-MM-DD or an accepted RFC3339 timestamp, parsed by the existing backend. */
  transaction_date: string;
  remark?: string;
  /** Creation accepts no non-empty attachment list; attach uploaded files afterward with the revision-guarded attachment endpoint. */
  images?: string;
  tags?: string;
  member_id?: NullableId | null;
  paid_by_member_id?: NullableId | null;
  /** @maxLength 128 */
  idempotency_key?: string;
}
