import type { Money } from './money.ts';
import type { NullableId } from './nullableId.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface DebtPlan {
  id: string;
  user_id: number;
  account_id: NullableId | null;
  name: string;
  original_principal: Money;
  opening_principal: Money;
  principal_balance: Money;
  interest_balance: Money;
  estimated_interest: NullableMoney | null;
  principal_paid: Money;
  interest_paid: Money;
  status: string;
  /** @minimum 0 */
  version: number;
  created_at: string;
  updated_at: string;
}
