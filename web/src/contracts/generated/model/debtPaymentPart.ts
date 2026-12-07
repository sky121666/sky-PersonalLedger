import type { NonnegativeMoney } from './nonnegativeMoney.ts';

export interface DebtPaymentPart {
  /** @minLength 1 */
  plan_id: string;
  principal?: NonnegativeMoney;
  booked_interest?: NonnegativeMoney;
  cash_interest?: NonnegativeMoney;
}
