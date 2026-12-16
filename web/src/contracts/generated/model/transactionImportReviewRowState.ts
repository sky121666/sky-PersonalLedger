
export type TransactionImportReviewRowState = typeof TransactionImportReviewRowState[keyof typeof TransactionImportReviewRowState];


export const TransactionImportReviewRowState = {
  review: 'review',
  different: 'different',
  new: 'new',
  duplicate: 'duplicate',
  invalid: 'invalid',
} as const;
