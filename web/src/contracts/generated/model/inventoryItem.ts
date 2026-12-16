import type { NullableId } from './nullableId.ts';
import type { NullableInventoryAppearance } from './nullableInventoryAppearance.ts';
import type { StockBatch } from './stockBatch.ts';

export interface InventoryItem {
  id: string;
  name: string;
  spec: string;
  category_id: NullableId | null;
  need_restock: boolean;
  appearance: NullableInventoryAppearance | null;
  archived: boolean;
  version: number;
  batches: StockBatch[];
  created_at: string;
  updated_at: string;
  barcode: string;
}
