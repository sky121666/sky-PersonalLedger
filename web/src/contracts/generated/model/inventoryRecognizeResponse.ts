import type { InventoryRecognizeCandidate } from './inventoryRecognizeCandidate.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type InventoryRecognizeResponse = SuccessEnvelope & {
  data: InventoryRecognizeCandidate;
};
