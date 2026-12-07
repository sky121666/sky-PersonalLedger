
export interface BackupRepaymentRequest {
  user_id: number;
  operation: string;
  target_id: string;
  key_hash: string;
  payload_hash: string;
  created_at: string;
}
