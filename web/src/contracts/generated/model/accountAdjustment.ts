import type { Money } from './money.ts';

export interface AccountAdjustment {
  /**
     * @minLength 1
     * @maxLength 36
     */
  account_id: string;
  balance_before: Money;
  balance_after: Money;
  difference: Money;
  /**
     * @minLength 1
     * @maxLength 36
     */
  log_id: string;
}
