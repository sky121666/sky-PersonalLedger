import type { AccountType } from './accountType.ts';
import type { DebtTrackingMode } from './debtTrackingMode.ts';
import type { Money } from './money.ts';
import type { NullableDate } from './nullableDate.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface CreateAccountRequest {
  /** @maxLength 128 */
  idempotency_key?: string;
  /** @minLength 1 */
  name: string;
  type: AccountType;
  icon?: string;
  color?: string;
  initial_balance?: Money;
  debt_tracking_mode?: DebtTrackingMode;
  /** @nullable */
  payment_day?: number | null;
  /** @nullable */
  billing_day?: number | null;
  credit_limit?: NullableMoney | null;
  /** @nullable */
  interest_rate?: number | null;
  start_date?: NullableDate | null;
  target_date?: NullableDate | null;
  remark?: string;
}
