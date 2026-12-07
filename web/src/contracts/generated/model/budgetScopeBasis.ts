
export type BudgetScopeBasis = typeof BudgetScopeBasis[keyof typeof BudgetScopeBasis];


export const BudgetScopeBasis = {
  current_settings_trial: 'current_settings_trial',
  recorded: 'recorded',
  unknown: 'unknown',
  inactive: 'inactive',
} as const;
