
export type CreateRecurringRequestFrequency = typeof CreateRecurringRequestFrequency[keyof typeof CreateRecurringRequestFrequency];


export const CreateRecurringRequestFrequency = {
  daily: 'daily',
  weekly: 'weekly',
  monthly: 'monthly',
  yearly: 'yearly',
} as const;
