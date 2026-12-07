import type { BackupFileInfo } from './backupFileInfo.ts';
import type { RestoreResult } from './restoreResult.ts';

export type RestoreResponseData = RestoreResult & {
  message?: string;
  pre_restore_backup?: BackupFileInfo;
};
