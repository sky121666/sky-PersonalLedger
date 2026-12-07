import type { InventoryCategory } from './inventoryCategory.ts';
import type { InventoryItem } from './inventoryItem.ts';

export interface InventorySnapshot {
  categories: InventoryCategory[];
  items: InventoryItem[];
}
