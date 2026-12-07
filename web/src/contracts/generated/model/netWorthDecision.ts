
export type NetWorthDecision = typeof NetWorthDecision[keyof typeof NetWorthDecision];


export const NetWorthDecision = {
  pending: 'pending',
  include: 'include',
  represented: 'represented',
} as const;
