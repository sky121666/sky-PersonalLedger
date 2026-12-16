
export type HomePreset = typeof HomePreset[keyof typeof HomePreset];


export const HomePreset = {
  overview: 'overview',
  budget: 'budget',
  transactions: 'transactions',
} as const;
