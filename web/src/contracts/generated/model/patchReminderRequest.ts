import type { NullableId } from './nullableId.ts';
import type { PatchReminderRequestPrincipalSpendingMode } from './patchReminderRequestPrincipalSpendingMode.ts';

/**
 * Absent fields retain values; explicit null clears supported metadata. Linked debt balances and history constrain account rebinding. PUT and PATCH share this body.
 */
export interface PatchReminderRequest {
  /** @minLength 1 */
  name?: string;
  account_id?: NullableId | null;
  /** @minLength 1 */
  loan_type?: string;
  /**
     * @minimum 1
     * @maximum 31
     */
  payment_day?: number;
  /**
     * @minimum 1
     * @maximum 31
     * @nullable
     */
  billing_day?: number | null;
  /**
     * @minimum 0
     * @maximum 365
     */
  advance_days?: number;
  /**
     * @minimum 0
     * @nullable
     */
  amount?: number | null;
  /**
     * @minimum 0
     * @nullable
     */
  principal?: number | null;
  /**
     * @minimum 0
     * @nullable
     */
  current_balance?: number | null;
  /**
     * @minimum 0
     * @maximum 100
     * @nullable
     */
  interest_rate?: number | null;
  /**
     * @minimum 0
     * @nullable
     */
  total_interest?: number | null;
  /**
     * YYYY-MM-DD; null or empty string clears.
     * @nullable
     */
  start_date?: string | null;
  /**
     * YYYY-MM-DD; null or empty string clears.
     * @nullable
     */
  target_date?: string | null;
  /** @nullable */
  color?: string | null;
  /** @nullable */
  remark?: string | null;
  /** @nullable */
  evidence?: string | null;
  /** @nullable */
  principal_spending_mode?: PatchReminderRequestPrincipalSpendingMode;
}
