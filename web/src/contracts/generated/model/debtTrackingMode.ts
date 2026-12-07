
export type DebtTrackingMode = typeof DebtTrackingMode[keyof typeof DebtTrackingMode];


export const DebtTrackingMode = {
  legacy: 'legacy',
  managed: 'managed',
} as const;
