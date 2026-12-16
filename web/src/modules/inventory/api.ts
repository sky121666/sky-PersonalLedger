import type { AxiosRequestConfig } from 'axios'
import {
  recognizeInventoryItem, getInventory, initializeInventory, createInventoryItem, updateInventoryItem,
  createInventoryBatch, updateInventoryBatch, createInventoryCategory,
  updateInventoryCategory, deleteInventoryCategory,
} from '@/contracts/generated/ledger'
import type {
  CreateInventoryItemRequest, UpdateInventoryItemRequest, CreateInventoryBatchRequest,
  UpdateInventoryBatchRequest, CreateInventoryCategoryRequest, UpdateInventoryCategoryRequest,
  InventorySnapshot, InventoryItem, StockBatch, InventoryCategory as ItemCategory,
} from '@/contracts/generated/model'
export type {
  RecognizeInventoryRequest, InventoryRecognizeCandidate, StockStatus, ItemKind, InventoryAppearance as Appearance,
  InventoryCategory as ItemCategory, StockBatch, InventoryItem,
} from '@/contracts/generated/model'

export type Inventory = InventorySnapshot
export type BatchInput = Pick<StockBatch, 'location' | 'status' | 'expires_on'> & Partial<Pick<StockBatch, 'quantity' | 'unit' | 'opened_on'>>
export type ItemInput = Pick<InventoryItem, 'name' | 'spec' | 'category_id' | 'appearance'> & Pick<CreateInventoryItemRequest, 'need_restock' | 'barcode'>
export type CategoryInput = Omit<ItemCategory, 'id' | 'version' | 'archived'>
export const inventoryApi = {
  recognize: async (body: Parameters<typeof recognizeInventoryItem>[0], config?: AxiosRequestConfig) => (await recognizeInventoryItem(body, config)).data,
  list: async (config?: AxiosRequestConfig) => (await getInventory(config)).data,
  initialize: async (config?: AxiosRequestConfig) => (await initializeInventory({}, config)).data,
  create: async (body: CreateInventoryItemRequest, config?: AxiosRequestConfig) => (await createInventoryItem(body, config)).data,
  update: async (id: string, body: UpdateInventoryItemRequest, config?: AxiosRequestConfig) => (await updateInventoryItem(id, body, config)).data,
  addBatch: async (id: string, body: CreateInventoryBatchRequest, config?: AxiosRequestConfig) => (await createInventoryBatch(id, body, config)).data,
  updateBatch: async (id: string, batchId: string, body: UpdateInventoryBatchRequest, config?: AxiosRequestConfig) => (await updateInventoryBatch(id, batchId, body, config)).data,
  createCategory: async (body: CreateInventoryCategoryRequest, config?: AxiosRequestConfig) => (await createInventoryCategory(body, config)).data,
  deleteCategory: async (id: string, version: number, config?: AxiosRequestConfig) => { await deleteInventoryCategory(id, { version }, config) },
  updateCategory: async (id: string, body: UpdateInventoryCategoryRequest, config?: AxiosRequestConfig) => (await updateInventoryCategory(id, body, config)).data,
}
