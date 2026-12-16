import type { InventoryRecognizeCandidateKind } from './inventoryRecognizeCandidateKind.ts';
import type { InventoryRecognizeCandidateMatchReason } from './inventoryRecognizeCandidateMatchReason.ts';

export interface InventoryRecognizeCandidate {
  name: string;
  spec: string;
  barcode: string;
  kind: InventoryRecognizeCandidateKind;
  category_id: string;
  category_name: string;
  location: string;
  unit: string;
  expires_on: string;
  opened_on: string;
  matched_item_id: string;
  matched_item_name: string;
  match_reason: InventoryRecognizeCandidateMatchReason;
  /** @nullable */
  quantity: number | null;
  /**
     * @minimum 0
     * @maximum 1
     */
  confidence: number;
  warnings: string[];
}
