import type { UpdateAutoBackupSettingsRequestFrequency } from './updateAutoBackupSettingsRequestFrequency.ts';

export interface UpdateAutoBackupSettingsRequest {
  enabled: boolean;
  frequency: UpdateAutoBackupSettingsRequestFrequency;
  /**
     * @minimum 0
     * @maximum 23
     */
  hour: number;
  /**
     * @minimum 1
     * @maximum 365
     */
  max_backups: number;
}
