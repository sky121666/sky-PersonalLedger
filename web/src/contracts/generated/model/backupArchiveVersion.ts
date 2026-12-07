
export type BackupArchiveVersion = typeof BackupArchiveVersion[keyof typeof BackupArchiveVersion];


export const BackupArchiveVersion = {
  '28': '2.8',
  '29': '2.9',
  '210': '2.10',
  '211': '2.11',
} as const;
