
export type BackupRecurringTransactionType = typeof BackupRecurringTransactionType[keyof typeof BackupRecurringTransactionType];


export const BackupRecurringTransactionType = {
  expense: 'expense',
  income: 'income',
} as const;
