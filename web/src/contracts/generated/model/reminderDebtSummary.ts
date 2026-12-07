import type { Money } from './money.ts';

export interface ReminderDebtSummary {
  total_debt: Money;
  total_paid: Money;
  total_principal: Money;
  progress: number;
  active_loans: number;
  paid_off_loans: number;
  next_payment_day: number;
  next_payment_name: string;
  days_until_next: number;
}
