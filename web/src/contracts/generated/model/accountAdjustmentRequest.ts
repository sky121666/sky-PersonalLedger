import type { Money } from './money.ts';

export interface AccountAdjustmentRequest {
  expected_balance: Money;
  actual_balance: Money;
  /**
     * @minLength 1
     * @maxLength 500
     */
  reason: string;
  /**
     * @minLength 1
     * @maxLength 128
     */
  request_id: string;
}
