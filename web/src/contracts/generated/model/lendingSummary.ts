import type { Money } from './money.ts';

export interface LendingSummary {
  total_lend_out: Money;
  total_borrow_in: Money;
  active_lend_out: number;
  active_borrow_in: number;
  settled_lend_out: number;
  settled_borrow_in: number;
  total_receivable: Money;
  total_payable: Money;
  net_lending: Money;
}
