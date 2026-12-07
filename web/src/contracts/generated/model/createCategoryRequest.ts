import type { IncomeExpenseType } from './incomeExpenseType.ts';

export interface CreateCategoryRequest {
  /** @minLength 1 */
  name: string;
  type: IncomeExpenseType;
  icon?: string;
  color?: string;
}
