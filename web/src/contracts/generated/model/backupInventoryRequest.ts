
export interface BackupInventoryRequest {
  category_id: string;
  user_id: number;
  key_hash: string;
  payload_hash: string;
  operation: string;
  item_id: string;
  batch_id: string;
}
