import type { IncomeExpenseType } from './incomeExpenseType.ts';

export interface Category {
  id: string;
  user_id: number;
  name: string;
  type: IncomeExpenseType;
  icon: string;
  color: string;
  is_system: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}
