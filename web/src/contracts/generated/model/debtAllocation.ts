import type { Money } from './money.ts';
import type { NullableId } from './nullableId.ts';

export interface DebtAllocation {
  id: string;
  user_id: number;
  operation_id: string;
  plan_id: string;
  principal_delta: Money;
  interest_delta: Money;
  principal_paid_delta: Money;
  interest_paid_delta: Money;
  cash_interest: Money;
  reversal_of: NullableId | null;
  created_at: string;
}
