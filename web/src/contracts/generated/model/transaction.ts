import type { Account } from './account.ts';
import type { Category } from './category.ts';
import type { Money } from './money.ts';
import type { NullableId } from './nullableId.ts';
import type { TransactionInterestSpendingMode } from './transactionInterestSpendingMode.ts';
import type { TransactionPrincipalSpendingMode } from './transactionPrincipalSpendingMode.ts';
import type { TransactionType } from './transactionType.ts';

export interface Transaction {
  id: string;
  user_id: number;
  type: TransactionType;
  amount: Money;
  principal_amount?: Money;
  interest_amount?: Money;
  spending_policy_version?: number;
  spending_amount?: Money;
  principal_spending_mode?: TransactionPrincipalSpendingMode;
  interest_spending_mode?: TransactionInterestSpendingMode;
  account_id: string;
  category_id: NullableId | null;
  to_account_id: NullableId | null;
  transaction_date: string;
  remark: string;
  /** Stored JSON array encoded as a string; do not reinterpret as an array in the wire DTO. */
  images: string;
  /** Stored JSON array of tag names encoded as a string. */
  tags: string;
  member_id?: string;
  paid_by_member_id?: string;
  source: string;
  reminder_id?: string;
  lending_id?: string;
  debt_operation_id?: string;
  recurring_id?: string;
  created_at: string;
  updated_at: string;
  account?: Account;
  to_account?: Account;
  category?: Category;
}
