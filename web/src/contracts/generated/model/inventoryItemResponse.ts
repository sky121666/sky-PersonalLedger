import type { InventoryItem } from './inventoryItem.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type InventoryItemResponse = SuccessEnvelope & {
  data: InventoryItem;
};
