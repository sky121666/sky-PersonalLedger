import type { Account } from './account.ts';
import type { Money } from './money.ts';

export interface AccountLog {
  debt_operation_id?: string;
  debt_effect_role?: string;
  unplanned_debt_delta?: Money;
  unapplied_delta?: Money;
  principal_paid_delta?: Money;
  unclassified_delta?: Money;
  id: string;
  user_id: number;
  account_id: string;
  type: string;
  amount: Money;
  balance_before: Money;
  balance_after: Money;
  transaction_id?: string;
  reminder_id?: string;
  lending_id?: string;
  remark: string;
  created_at: string;
  account?: Account;
}
