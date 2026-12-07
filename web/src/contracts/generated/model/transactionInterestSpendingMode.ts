
export type TransactionInterestSpendingMode = typeof TransactionInterestSpendingMode[keyof typeof TransactionInterestSpendingMode];


export const TransactionInterestSpendingMode = {
  new_expense: 'new_expense',
  already_recorded: 'already_recorded',
} as const;
