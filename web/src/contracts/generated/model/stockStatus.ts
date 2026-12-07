
export type StockStatus = typeof StockStatus[keyof typeof StockStatus];


export const StockStatus = {
  have: 'have',
  low: 'low',
  none: 'none',
  unknown: 'unknown',
} as const;
