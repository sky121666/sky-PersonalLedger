import type { Money } from './money.ts';

export interface BackupBudgetRevision {
  id: string;
  user_id: number;
  budget_id: string;
  /** @minimum 0 */
  revision: number;
  effective_month: string;
  legacy_trial_month: string;
  amount: Money;
  alert_threshold: number;
  is_active: boolean;
  created_at: string;
}
