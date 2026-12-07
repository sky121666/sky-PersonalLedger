
export interface TestEmailNotificationRequest {
  /** @minLength 1 */
  smtp_host: string;
  smtp_port?: number;
  /** @minLength 1 */
  smtp_user: string;
  smtp_password?: string;
  smtp_from?: string;
  email_to?: string;
}
