
export type TransactionImportPreviewFormat = typeof TransactionImportPreviewFormat[keyof typeof TransactionImportPreviewFormat];


export const TransactionImportPreviewFormat = {
  csv: 'csv',
  json: 'json',
  wechat: 'wechat',
  alipay: 'alipay',
} as const;
