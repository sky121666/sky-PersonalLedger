import type { InventoryAppearanceKind } from './inventoryAppearanceKind.ts';

export interface InventoryAppearance {
  kind: InventoryAppearanceKind;
  /**
     * @minLength 1
     * @maxLength 120
     */
  value: string;
  /** @pattern ^#[0-9a-fA-F]{6}$ */
  color: string;
}
