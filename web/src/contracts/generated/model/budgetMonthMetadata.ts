import type { BudgetMonthMetadataMonthTimezoneBasis } from './budgetMonthMetadataMonthTimezoneBasis.ts';

export interface BudgetMonthMetadata {
  contract_version: number;
  month: string;
  current_month: string;
  next_month: string;
  month_timezone: string;
  unknown_scope_count: number;
  month_utc_offset_seconds: number;
  month_timezone_basis: BudgetMonthMetadataMonthTimezoneBasis;
}
