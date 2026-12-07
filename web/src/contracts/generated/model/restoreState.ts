
export type RestoreState = typeof RestoreState[keyof typeof RestoreState];


export const RestoreState = {
  unknown: 'unknown',
  not_committed: 'not_committed',
  committed_pending: 'committed_pending',
  completed: 'completed',
} as const;
