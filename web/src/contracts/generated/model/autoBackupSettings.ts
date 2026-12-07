import type { UpdateAutoBackupSettingsRequest } from './updateAutoBackupSettingsRequest.ts';

export type AutoBackupSettings = UpdateAutoBackupSettingsRequest & {
  last_backup?: string;
};
