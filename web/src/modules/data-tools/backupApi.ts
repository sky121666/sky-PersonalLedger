import type { AxiosRequestConfig } from 'axios'
import client from '@/platform/http/client'
import { getAutoBackupSettings, listAutoBackups, updateAutoBackupSettings, triggerAutoBackup } from '@/contracts/generated/ledger'
import type { UpdateAutoBackupSettingsRequest } from '@/contracts/generated/model'
export type { AutoBackupSettings, BackupFileInfo as BackupFile } from '@/contracts/generated/model'

export const backupApi = {
  download: (config?: AxiosRequestConfig) => client.get<Blob>('/backup', { ...config, responseType: 'blob' }),
  settings: async (config?: AxiosRequestConfig) => (await getAutoBackupSettings(config)).data,
  files: async (config?: AxiosRequestConfig) => (await listAutoBackups(config)).data,
  save: async (value: UpdateAutoBackupSettingsRequest, config?: AxiosRequestConfig) => (await updateAutoBackupSettings(value, config)).data,
  trigger: async (config?: AxiosRequestConfig) => (await triggerAutoBackup(config)).data,
}
