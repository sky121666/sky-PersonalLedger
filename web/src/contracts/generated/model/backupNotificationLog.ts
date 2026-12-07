
export interface BackupNotificationLog {
  id: string;
  user_id: number;
  type: string;
  title: string;
  content: string;
  channel: string;
  status: string;
  error: string;
  created_at: string;
}
