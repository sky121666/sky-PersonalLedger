
export type BackupRecurringTransactionFrequency = typeof BackupRecurringTransactionFrequency[keyof typeof BackupRecurringTransactionFrequency];


export const BackupRecurringTransactionFrequency = {
  daily: 'daily',
  weekly: 'weekly',
  monthly: 'monthly',
  yearly: 'yearly',
} as const;
