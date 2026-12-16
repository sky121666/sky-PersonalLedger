import type { StockStatus } from './stockStatus.ts';

export interface StockBatch {
  id: string;
  item_id: string;
  location: string;
  status: StockStatus;
  expires_on: string;
  confirmed_on: string;
  version: number;
  /** @nullable */
  quantity: number | null;
  unit: string;
  opened_on: string;
}
