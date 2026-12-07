import type { Category } from './category.ts';
import type { FamilyMember } from './familyMember.ts';
import type { Money } from './money.ts';
import type { NullableId } from './nullableId.ts';

export interface BudgetRecord {
  id: string;
  user_id: number;
  category_id: NullableId | null;
  member_id?: string;
  amount: Money;
  period: string;
  alert_threshold: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  category?: Category;
  member?: FamilyMember;
}
