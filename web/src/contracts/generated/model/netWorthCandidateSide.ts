
export type NetWorthCandidateSide = typeof NetWorthCandidateSide[keyof typeof NetWorthCandidateSide];


export const NetWorthCandidateSide = {
  asset: 'asset',
  liability: 'liability',
  '': '',
} as const;
