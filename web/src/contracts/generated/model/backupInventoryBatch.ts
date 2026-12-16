
export interface BackupInventoryBatch {
  id: string;
  user_id: number;
  item_id: string;
  location: string;
  status: string;
  expires_on: string;
  confirmed_on: string;
  /** @minimum 0 */
  version: number;
  /** @nullable */
  quantity?: number | null;
  unit?: string;
  opened_on?: string;
}
