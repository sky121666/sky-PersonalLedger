
export type QuickEntryCandidateType = typeof QuickEntryCandidateType[keyof typeof QuickEntryCandidateType];


export const QuickEntryCandidateType = {
  expense: 'expense',
  income: 'income',
} as const;
