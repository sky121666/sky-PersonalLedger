import type { BackupRecurringTransactionFrequency } from './backupRecurringTransactionFrequency.ts';
import type { BackupRecurringTransactionType } from './backupRecurringTransactionType.ts';
import type { Money } from './money.ts';

export interface BackupRecurringTransaction {
  /**
     * @minLength 1
     * @maxLength 36
     */
  id: string;
  user_id: number;
  /**
     * @minLength 1
     * @maxLength 100
     */
  name: string;
  type: BackupRecurringTransactionType;
  /**
     * @minLength 1
     * @maxLength 36
     */
  account_id: string;
  /** @nullable */
  category_id: string | null;
  amount: Money;
  remark: string;
  frequency: BackupRecurringTransactionFrequency;
  start_date: string;
  tags: string;
  /** @nullable */
  day_of_week: number | null;
  /** @nullable */
  day_of_month: number | null;
  /** @nullable */
  month_of_year: number | null;
  /** @nullable */
  end_date: string | null;
  /** @nullable */
  last_executed_at: string | null;
  /** @nullable */
  next_execute_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}
