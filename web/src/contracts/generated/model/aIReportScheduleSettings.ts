
export interface AIReportScheduleSettings {
  enabled: boolean;
  weekly_enabled: boolean;
  monthly_enabled: boolean;
  hour: number;
  last_weekly_run?: string;
  last_monthly_run?: string;
}
