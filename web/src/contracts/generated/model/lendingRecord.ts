import type { Account } from './account.ts';
import type { Lending } from './lending.ts';
import type { Money } from './money.ts';
import type { NullableId } from './nullableId.ts';
import type { Transaction } from './transaction.ts';

export interface LendingRecord {
  id: string;
  lending_id: string;
  user_id: number;
  type: string;
  amount: Money;
  record_date: string;
  account_id: NullableId | null;
  transaction_id: NullableId | null;
  remark: string;
  evidence: string;
  created_at: string;
  updated_at: string;
  lending?: Lending;
  account?: Account;
  transaction?: Transaction;
}
