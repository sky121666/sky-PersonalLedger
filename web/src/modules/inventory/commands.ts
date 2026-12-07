import type { AxiosRequestConfig } from 'axios'
import { useQueryClient } from '@tanstack/vue-query'
import { invalidateLedgerChange, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { inventoryApi, type Inventory, type InventoryItem, type ItemCategory } from './api'
import { mergeInventory, removeInventoryCategory } from './cache'
import { inventoryQueries } from './queries'

export function useInventoryCommands() {
  const client = useQueryClient()
  const identity = useQueryIdentity()
  function commit(owner: QueryIdentity, result: Partial<Inventory>) {
    client.setQueryData<Inventory>(inventoryQueries.current(owner).queryKey, current => mergeInventory(current, result, true))
  }
  const commitItem = (item: InventoryItem, owner: QueryIdentity) => commit(owner, { items: [item] })
  const commitCategory = (category: ItemCategory, owner: QueryIdentity) => commit(owner, { categories: [category] })
  async function change<Result>(
    operation: (config: AxiosRequestConfig) => Promise<Result>,
    confirmed: (result: Result, owner: QueryIdentity) => void,
  ) {
    const owner = identity.value
    if (owner.userId === null) throw Error('当前用户尚未确认')
    let result: Result
    try {
      result = await operation(sessionRequestOptions(owner))
      if (owner !== identity.value) throw Error('会话已变化，请重新读取物品状态')
      confirmed(result, owner)
    } finally {
      await invalidateLedgerChange(client, owner, { kind: 'inventory' })
    }
    if (owner !== identity.value) throw Error('会话已变化，请重新读取物品状态')
    return result
  }
  return {
    initialize: () => change(config => inventoryApi.initialize(config), (result, owner) => commit(owner, result)),
    create: (body: Parameters<typeof inventoryApi.create>[0]) => change(config => inventoryApi.create(body, config), commitItem),
    update: (id: string, body: Parameters<typeof inventoryApi.update>[1]) => change(config => inventoryApi.update(id, body, config), commitItem),
    addBatch: (id: string, body: Parameters<typeof inventoryApi.addBatch>[1]) => change(config => inventoryApi.addBatch(id, body, config), commitItem),
    updateBatch: (id: string, batchId: string, body: Parameters<typeof inventoryApi.updateBatch>[2]) => change(config => inventoryApi.updateBatch(id, batchId, body, config), commitItem),
    createCategory: (body: Parameters<typeof inventoryApi.createCategory>[0]) => change(config => inventoryApi.createCategory(body, config), commitCategory),
    updateCategory: (id: string, body: Parameters<typeof inventoryApi.updateCategory>[1]) => change(config => inventoryApi.updateCategory(id, body, config), commitCategory),
    deleteCategory: (id: string, version: number) => change(async config => {
      try { await inventoryApi.deleteCategory(id, version, config) }
      catch (error) {
        if (error instanceof SessionUnavailableError || (error as { status?: number })?.status !== 404) throw error
      }
    }, (_, owner) => {
      client.setQueryData<Inventory>(inventoryQueries.current(owner).queryKey, current => removeInventoryCategory(current, id, version))
    }),
  }
}
