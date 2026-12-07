import type { AccountLog } from './accountLog.ts';
import type { DebtAllocation } from './debtAllocation.ts';
import type { DebtOperation } from './debtOperation.ts';
import type { Money } from './money.ts';
import type { Transaction } from './transaction.ts';

export interface DebtOperationDetails {
  operation: DebtOperation;
  /** @nullable */
  allocations: DebtAllocation[] | null;
  /** @nullable */
  account_effects: AccountLog[] | null;
  /** @nullable */
  transactions: Transaction[] | null;
  unallocated_amount: Money;
  active_allocations: DebtOperation[];
}
