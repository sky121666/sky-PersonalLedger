import type { NonnegativeMoney } from './nonnegativeMoney.ts';
import type { NullableId } from './nullableId.ts';
import type { PositiveMoney } from './positiveMoney.ts';
import type { RecordReminderPaymentRequestInterestSpendingMode } from './recordReminderPaymentRequestInterestSpendingMode.ts';
import type { RecordReminderPaymentRequestPrincipalSpendingMode } from './recordReminderPaymentRequestPrincipalSpendingMode.ts';
import type { RecordReminderPaymentRequestSpendingPolicyVersion } from './recordReminderPaymentRequestSpendingPolicyVersion.ts';

/**
 * Version zero/omission is legacy. Version one requires account_id; principal mode can inherit a valid stored reminder mode and omitted interest mode defaults to new_expense. Adapters must confirm capability before policy-bearing requests.
 */
export interface RecordReminderPaymentRequest {
  /**
     * Optional for native/legacy compatibility. Preserve the caller's original value on retries.
     * @maxLength 128
     */
  idempotency_key?: string;
  amount: PositiveMoney;
  principal_amount?: NonnegativeMoney;
  interest_amount?: NonnegativeMoney;
  account_id?: NullableId | null;
  spending_policy_version?: RecordReminderPaymentRequestSpendingPolicyVersion;
  principal_spending_mode?: RecordReminderPaymentRequestPrincipalSpendingMode;
  interest_spending_mode?: RecordReminderPaymentRequestInterestSpendingMode;
}
