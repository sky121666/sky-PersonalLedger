
export type InventoryAppearanceKind = typeof InventoryAppearanceKind[keyof typeof InventoryAppearanceKind];


export const InventoryAppearanceKind = {
  icon: 'icon',
  emoji: 'emoji',
} as const;
