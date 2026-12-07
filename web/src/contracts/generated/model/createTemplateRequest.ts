import type { IncomeExpenseType } from './incomeExpenseType.ts';
import type { NullableId } from './nullableId.ts';

export interface CreateTemplateRequest {
  /** @minLength 1 */
  name: string;
  type: IncomeExpenseType;
  /** @minimum 0 */
  amount?: number;
  /** @minLength 1 */
  account_id: string;
  category_id?: NullableId | null;
  remark?: string;
}
