import type { InventorySnapshot } from './inventorySnapshot.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type InventoryResponse = SuccessEnvelope & {
  data: InventorySnapshot;
};
