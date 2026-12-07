
export type TransactionImportPreviewStatus = typeof TransactionImportPreviewStatus[keyof typeof TransactionImportPreviewStatus];


export const TransactionImportPreviewStatus = {
  previewed: 'previewed',
  validated: 'validated',
  committed: 'committed',
  rolled_back: 'rolled_back',
} as const;
