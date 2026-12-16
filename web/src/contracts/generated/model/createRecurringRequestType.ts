
export type CreateRecurringRequestType = typeof CreateRecurringRequestType[keyof typeof CreateRecurringRequestType];


export const CreateRecurringRequestType = {
  expense: 'expense',
  income: 'income',
} as const;
