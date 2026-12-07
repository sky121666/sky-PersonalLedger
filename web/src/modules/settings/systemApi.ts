import type { AxiosRequestConfig } from 'axios'
import { getEntryPath, setEntryPath, generateEntryPath, disableEntryPath } from '@/contracts/generated/ledger'
export type { EntryPath as EntryPathResponse } from '@/contracts/generated/model'

export const systemApi = {
  async getEntryPath(config?: AxiosRequestConfig) {
    return (await getEntryPath(config)).data
  },

  async setEntryPath(entryPath: string, config?: AxiosRequestConfig) {
    return (await setEntryPath({ entry_path: entryPath }, config)).data
  },

  async generateEntryPath(options?: { draft?: boolean }, config?: AxiosRequestConfig) {
    return (await generateEntryPath(options, config)).data
  },

  async disableEntryPath(config?: AxiosRequestConfig) {
    return (await disableEntryPath(config)).data
  }
}
