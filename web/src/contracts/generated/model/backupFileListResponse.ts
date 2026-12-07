import type { BackupFileListResponseData } from './backupFileListResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type BackupFileListResponse = SuccessEnvelope & {
  data: BackupFileListResponseData;
};
