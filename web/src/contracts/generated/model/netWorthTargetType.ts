
export type NetWorthTargetType = typeof NetWorthTargetType[keyof typeof NetWorthTargetType];


export const NetWorthTargetType = {
  account: 'account',
  lending: 'lending',
  debt_plan: 'debt_plan',
  reminder: 'reminder',
} as const;
