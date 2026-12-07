import type { SetupDatabaseStatus } from './setupDatabaseStatus.ts';

export type SetupAppliedResponseData = {
  restart_required: true;
  config_path: string;
  database: SetupDatabaseStatus;
};
