
export interface NotificationSetting {
  id: number;
  user_id: number;
  enabled: boolean;
  wecom_enabled: boolean;
  dingtalk_enabled: boolean;
  email_enabled: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  smtp_from: string;
  email_to: string;
  webhook_enabled: boolean;
  notify_payment_due: boolean;
  notify_budget_alert: boolean;
  notify_inventory_expiry: boolean;
  notify_lending_due: boolean;
  notify_login: boolean;
  notify_annual_report: boolean;
  advance_days: number;
  created_at: string;
  updated_at: string;
}
