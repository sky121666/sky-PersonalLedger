import type { CreateRecurringRequestFrequency } from './createRecurringRequestFrequency.ts';
import type { CreateRecurringRequestType } from './createRecurringRequestType.ts';
import type { Money } from './money.ts';

export interface CreateRecurringRequest {
  /**
     * @minLength 1
     * @maxLength 100
     */
  name: string;
  type: CreateRecurringRequestType;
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
  remark?: string;
  frequency: CreateRecurringRequestFrequency;
  start_date: string;
  request_id: string;
}
