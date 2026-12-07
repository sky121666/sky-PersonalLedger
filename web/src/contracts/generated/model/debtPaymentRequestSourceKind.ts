
export type DebtPaymentRequestSourceKind = typeof DebtPaymentRequestSourceKind[keyof typeof DebtPaymentRequestSourceKind];


export const DebtPaymentRequestSourceKind = {
  account: 'account',
  external: 'external',
} as const;
