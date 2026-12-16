
export interface BackupNotificationSettings {
  notify_payment_due: boolean;
  notify_budget_alert: boolean;
  notify_inventory_expiry?: boolean;
  notify_lending_due: boolean;
  notify_login: boolean;
  notify_annual_report: boolean;
  advance_days: number;
}
