import type { Money } from './money.ts';
import type { MonthlyReportData } from './monthlyReportData.ts';
import type { ReportCategoryStat } from './reportCategoryStat.ts';

export interface YearlyReport {
  year: number;
  total_income: Money;
  total_expense: Money;
  net_savings: Money;
  savings_rate: number;
  /**
     * @minItems 12
     * @maxItems 12
     */
  monthly_data: MonthlyReportData[];
  top_expenses: ReportCategoryStat[];
  top_incomes: ReportCategoryStat[];
  transaction_count: number;
  average_expense: Money;
  average_income: Money;
  max_expense_month: string;
  min_expense_month: string;
  best_savings_month: string;
  max_single_expense: Money;
  max_expense_remark: string;
  active_days: number;
  daily_avg_expense: Money;
}
