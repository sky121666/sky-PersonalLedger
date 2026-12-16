
export type RecurringRuleFrequency = typeof RecurringRuleFrequency[keyof typeof RecurringRuleFrequency];


export const RecurringRuleFrequency = {
  daily: 'daily',
  weekly: 'weekly',
  monthly: 'monthly',
  yearly: 'yearly',
} as const;
