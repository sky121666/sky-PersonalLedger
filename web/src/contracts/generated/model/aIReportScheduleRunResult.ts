
export interface AIReportScheduleRunResult {
  report_type: string;
  period_start: string;
  period_end: string;
  attempted: number;
  succeeded: number;
  skipped: number;
  failed: number;
}
