import type { Money } from './money.ts';
import type { RecurringRuleFrequency } from './recurringRuleFrequency.ts';
import type { RecurringRuleType } from './recurringRuleType.ts';

export interface RecurringRule {
  /**
     * @minLength 1
     * @maxLength 36
     */
  id: string;
  /**
     * @minLength 1
     * @maxLength 100
     */
  name: string;
  type: RecurringRuleType;
  /**
     * @minLength 1
     * @maxLength 36
     */
  account_id: string;
  /**
     * @minLength 1
     * @maxLength 36
     */
  category_id?: string;
  amount: Money;
  remark: string;
  frequency: RecurringRuleFrequency;
  start_date: string;
  next_date: string;
  due: boolean;
  is_active: boolean;
  revision: string;
}
