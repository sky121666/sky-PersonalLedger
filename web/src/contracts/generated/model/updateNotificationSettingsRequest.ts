
/**
 * Omitting notify_inventory_expiry preserves its previous value (default true). For other fields, omitted booleans/numbers become false/zero. Empty endpoint strings preserve stored endpoints; empty SMTP password preserves it. Empty signing secrets preserve only if the corresponding endpoint is unchanged.
 */
export interface UpdateNotificationSettingsRequest {
  enabled?: boolean;
  wecom_enabled?: boolean;
  wecom_webhook?: string;
  dingtalk_enabled?: boolean;
  dingtalk_webhook?: string;
  dingtalk_secret?: string;
  email_enabled?: boolean;
  smtp_host?: string;
  smtp_port?: number;
  smtp_user?: string;
  smtp_password?: string;
  smtp_from?: string;
  email_to?: string;
  webhook_enabled?: boolean;
  webhook_url?: string;
  webhook_secret?: string;
  notify_payment_due?: boolean;
  notify_budget_alert?: boolean;
  notify_inventory_expiry?: boolean;
  notify_lending_due?: boolean;
  notify_annual_report?: boolean;
  advance_days?: number;
}
