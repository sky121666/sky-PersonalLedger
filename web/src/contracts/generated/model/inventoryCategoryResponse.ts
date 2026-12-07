import type { InventoryCategory } from './inventoryCategory.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type InventoryCategoryResponse = SuccessEnvelope & {
  data: InventoryCategory;
};
