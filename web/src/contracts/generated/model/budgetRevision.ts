import type { Money } from './money.ts';

export interface BudgetRevision {
  id: string;
  user_id: number;
  budget_id: string;
  revision: number;
  effective_month: string;
  legacy_trial_month?: string;
  amount: Money;
  alert_threshold: number;
  is_active: boolean;
  created_at: string;
}
