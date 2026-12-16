import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import { afterEach, beforeEach, expect, it } from 'vitest'
import client from '@/platform/http/client'
import { bindSessionPort } from '@/platform/session/port'
import { inventoryApi } from './api'

const originalAdapter = client.defaults.adapter
const requests: InternalAxiosRequestConfig[] = []
let result: unknown
beforeEach(() => {
  requests.length = 0
  bindSessionPort({ accessToken: null, userId: 1, sessionGeneration: 0, refresh: async () => false, clearSession() {}, onExpired() {} })
  client.defaults.adapter = (async config => {
    requests.push(config)
    return { data: { code: 0, message: 'ok', data: result }, status: 200, statusText: 'OK', headers: {}, config }
  }) satisfies AxiosAdapter
})
afterEach(() => { client.defaults.adapter = originalAdapter })

it('unpacks the inventory envelope and carries cancellation to the generated transport', async () => {
  result = { items: [], categories: [] }
  const controller = new AbortController()
  expect(await inventoryApi.list({ signal: controller.signal })).toEqual(result)
  expect(requests[0]?.signal).toBe(controller.signal)
  expect(requests[0]?.url).toBe('/inventory')
})

it('preserves replay IDs, explicit nulls and versions while encoding inventory IDs', async () => {
  result = { id: 'item/fixture', version: 4, barcode: '', need_restock: false, batches: [] }
  const batch = { location: '厨房', status: 'have' as const, expires_on: '' }
  const item = { name: 'fixture', spec: '', need_restock: true, category_id: null, appearance: null }
  await inventoryApi.create({ ...item, batch, request_id: 'fixture-request-1' })
  expect(JSON.parse(requests[0]!.data)).toEqual({ ...item, batch, request_id: 'fixture-request-1' })
  expect(await inventoryApi.update('item/fixture', { ...item, archived: true, version: 4 })).toEqual(result)
  expect(requests[1]?.url).toBe('/inventory/items/item%2Ffixture')
  expect(JSON.parse(requests[1]!.data)).toEqual({ ...item, archived: true, version: 4 })
  await inventoryApi.addBatch('item/fixture', { ...batch, request_id: 'fixture-request-2' })
  await inventoryApi.updateBatch('item/fixture', 'batch/fixture', { ...batch, version: 5 })
  expect(JSON.parse(requests[2]!.data).request_id).toBe('fixture-request-2')
  expect(requests[3]?.url).toBe('/inventory/items/item%2Ffixture/batches/batch%2Ffixture')
  expect(JSON.parse(requests[3]!.data).version).toBe(5)
  result = undefined
  await inventoryApi.deleteCategory('category/fixture', 8)
  expect(requests[4]?.url).toBe('/inventory/categories/category%2Ffixture')
  expect(JSON.parse(requests[4]!.data)).toEqual({ version: 8 })
})
