
export type ApiTokenScope = typeof ApiTokenScope[keyof typeof ApiTokenScope];


export const ApiTokenScope = {
  'ledger:read': 'ledger:read',
  'ledger:write': 'ledger:write',
  'report:read': 'report:read',
  'upload:read': 'upload:read',
  'upload:write': 'upload:write',
} as const;
