
export type ListTransactionsScope = typeof ListTransactionsScope[keyof typeof ListTransactionsScope];


export const ListTransactionsScope = {
  ledger: 'ledger',
  statistics: 'statistics',
} as const;
