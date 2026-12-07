
export type NetWorthSnapshotCoverage = typeof NetWorthSnapshotCoverage[keyof typeof NetWorthSnapshotCoverage];


export const NetWorthSnapshotCoverage = {
  complete: 'complete',
  pending: 'pending',
} as const;
