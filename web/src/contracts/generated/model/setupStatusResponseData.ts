import type { SetupDatabaseStatus } from './setupDatabaseStatus.ts';

export type SetupStatusResponseData = {
  initialized: boolean;
  database?: SetupDatabaseStatus;
};
