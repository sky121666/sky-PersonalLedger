
export type IncomeExpenseType = typeof IncomeExpenseType[keyof typeof IncomeExpenseType];


export const IncomeExpenseType = {
  income: 'income',
  expense: 'expense',
} as const;
