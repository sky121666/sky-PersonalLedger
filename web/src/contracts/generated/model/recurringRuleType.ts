
export type RecurringRuleType = typeof RecurringRuleType[keyof typeof RecurringRuleType];


export const RecurringRuleType = {
  expense: 'expense',
  income: 'income',
} as const;
