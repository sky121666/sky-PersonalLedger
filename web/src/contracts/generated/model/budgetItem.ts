import type { BudgetScopeBasis } from './budgetScopeBasis.ts';
import type { Money } from './money.ts';
import type { NullableId } from './nullableId.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface BudgetItem {
  id: string;
  category_id: NullableId | null;
  category_name?: string;
  member_id?: string;
  member_name?: string;
  amount: NullableMoney | null;
  spent: Money;
  remaining: NullableMoney | null;
  /** @nullable */
  percentage: number | null;
  alert_threshold: number;
  scope_basis: BudgetScopeBasis;
  latest_revision: number;
  revision: number;
  effective_month: string;
  is_active: boolean;
}
