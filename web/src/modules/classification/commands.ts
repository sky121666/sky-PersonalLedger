import { currentQueryIdentity, publishLedgerChange } from '@/platform/query'
import { categoryApi, type CreateCategoryParams, type UpdateCategoryParams } from './categoryApi'
import { tagApi, type CreateTagRequest } from './tagApi'

export const categoryCommands = {
  async create(params: CreateCategoryParams) {
    const owner = currentQueryIdentity()
    const result = await categoryApi.create(params)
    void publishLedgerChange({ kind: 'classification' }, owner)
    return result
  },
  async update(id: string, params: UpdateCategoryParams) {
    const owner = currentQueryIdentity()
    const result = await categoryApi.update(id, params)
    void publishLedgerChange({ kind: 'classification' }, owner)
    return result
  },
  async delete(id: string) {
    const owner = currentQueryIdentity()
    const result = await categoryApi.delete(id)
    void publishLedgerChange({ kind: 'classification' }, owner)
    return result
  },
}

export const tagCommands = {
  async create(params: CreateTagRequest) {
    const owner = currentQueryIdentity()
    const result = await tagApi.create(params)
    void publishLedgerChange({ kind: 'classification' }, owner)
    return result
  },
  async update(id: string, params: CreateTagRequest) {
    const owner = currentQueryIdentity()
    const result = await tagApi.update(id, params)
    void publishLedgerChange({ kind: 'classification' }, owner)
    return result
  },
  async delete(id: string) {
    const owner = currentQueryIdentity()
    const result = await tagApi.delete(id)
    void publishLedgerChange({ kind: 'classification' }, owner)
    return result
  },
}
