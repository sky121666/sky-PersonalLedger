
export type UploadFileRequestCategory = typeof UploadFileRequestCategory[keyof typeof UploadFileRequestCategory];


export const UploadFileRequestCategory = {
  transactions: 'transactions',
  lendings: 'lendings',
  reminders: 'reminders',
} as const;
