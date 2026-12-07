import type { NullableDateTime } from './nullableDateTime.ts';

export interface BackupAIReport {
  id: string;
  user_id: number;
  report_type: string;
  period_start: string;
  period_end: string;
  status: string;
  snapshot_json: string;
  content_json: string;
  provider_id: string;
  provider_name: string;
  model: string;
  prompt_version: string;
  error_message?: string;
  created_at: string;
  updated_at: string;
  deleted_at: NullableDateTime | null;
}
