
export type NetWorthTargetSide = typeof NetWorthTargetSide[keyof typeof NetWorthTargetSide];


export const NetWorthTargetSide = {
  asset: 'asset',
  liability: 'liability',
} as const;
