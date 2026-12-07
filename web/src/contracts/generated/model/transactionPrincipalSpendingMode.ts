
export type TransactionPrincipalSpendingMode = typeof TransactionPrincipalSpendingMode[keyof typeof TransactionPrincipalSpendingMode];


export const TransactionPrincipalSpendingMode = {
  repayment: 'repayment',
  on_payment: 'on_payment',
} as const;
