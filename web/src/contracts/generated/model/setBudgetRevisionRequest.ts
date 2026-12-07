import type { NullableId } from './nullableId.ts';

export interface SetBudgetRevisionRequest {
  category_id?: NullableId | null;
  member_id?: NullableId | null;
  /** @pattern ^\d{4}-\d{2}$ */
  effective_month: string;
  /** @minimum 0 */
  expected_revision: number;
  /**
     * Exact non-negative decimal with at most two significant fractional digits. An active allowance must be positive.
     * @minimum 0
     */
  amount: number;
  /**
     * @minimum 1
     * @maximum 100
     */
  alert_threshold: number;
  is_active: boolean;
}
