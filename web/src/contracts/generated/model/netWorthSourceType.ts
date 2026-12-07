
export type NetWorthSourceType = typeof NetWorthSourceType[keyof typeof NetWorthSourceType];


export const NetWorthSourceType = {
  lending: 'lending',
  debt_plan: 'debt_plan',
  reminder: 'reminder',
} as const;
