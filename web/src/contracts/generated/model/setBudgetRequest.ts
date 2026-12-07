import type { NullableId } from './nullableId.ts';

export interface SetBudgetRequest {
  category_id?: NullableId | null;
  member_id?: NullableId | null;
  /** @exclusiveMinimum 0 */
  amount: number;
  alert_threshold?: number;
}
