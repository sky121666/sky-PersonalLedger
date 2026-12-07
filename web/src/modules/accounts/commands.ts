import { currentQueryIdentity, publishLedgerChange } from '@/platform/query'
import { accountApi, type UpdateAccountParams } from './api'

export const accountCommands = {
  async update(id: string, params: UpdateAccountParams) {
    const owner = currentQueryIdentity()
    const result = await accountApi.update(id, params)
    void publishLedgerChange({ kind: 'account', accountIds: [id] }, owner)
    return result
  },
  async delete(id: string) {
    const owner = currentQueryIdentity()
    await accountApi.delete(id)
    void publishLedgerChange({ kind: 'account', accountIds: [id] }, owner)
  },
  async archive(id: string, archived: boolean) {
    const owner = currentQueryIdentity()
    await accountApi.archive(id, archived)
    void publishLedgerChange({ kind: 'account', accountIds: [id] }, owner)
  },
  async updateSort(ids: string[]) {
    const owner = currentQueryIdentity()
    await accountApi.updateSort(ids)
    void publishLedgerChange({ kind: 'account' }, owner)
  },
}
