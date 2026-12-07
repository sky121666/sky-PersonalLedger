import type { AutoBackupSettings } from './autoBackupSettings.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AutoBackupSettingsResponse = SuccessEnvelope & {
  data: AutoBackupSettings;
};
