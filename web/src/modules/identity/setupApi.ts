import type { AxiosRequestConfig } from 'axios'
import { setupAccessConfig } from '@/utils/setupAccess'
import { getSetupStatus, testSetupDatabase, applySetupDatabase } from '@/contracts/generated/ledger'
import type { TestDatabaseRequest } from '@/contracts/generated/model'
export type { SetupDatabaseStatus, SetupStatusResponseData as SetupStatus, TestDatabaseRequest } from '@/contracts/generated/model'

export const setupApi = {
  async getStatus(config?: AxiosRequestConfig) {
    return (await getSetupStatus(config)).data
  },

  async testDatabase(data: TestDatabaseRequest) {
    return (await testSetupDatabase(data, undefined, setupAccessConfig())).data
  },

  async applyDatabase(data: TestDatabaseRequest) {
    return (await applySetupDatabase(data, undefined, setupAccessConfig())).data
  }
}
