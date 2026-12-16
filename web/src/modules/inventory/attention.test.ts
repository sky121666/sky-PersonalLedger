import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InventoryItem, StockStatus } from './api'
import { readInventorySnoozes, selectInventoryAttentionItems, snoozeInventoryAttention } from './attention'

const today = '2026-10-20'
function item(id: string, status: StockStatus, expires_on = ''): InventoryItem {
  return { id, name: id, spec: '', appearance: null, category_id: null, barcode: '', need_restock: false, archived: false,
    version: 1, created_at: '', updated_at: '', batches: [
      { id, item_id: id, location: '', version: 1, quantity: null, unit: '', opened_on: '', confirmed_on: '', status, expires_on },
    ] }
}
afterEach(() => vi.unstubAllGlobals())

describe('今日待办', () => {
  it('先过期再临期，包含第 7 天，排除第 8 天、归档和已用完批次的日期', () => {
    const items = [item('low','low'), item('later','have','2026-10-28'), item('soon','have','2026-10-27'),
      item('expired','have','2026-10-19'), item('today','have',today), item('none','none','2026-10-01'),
      { ...item('archived','low'), archived:true }, { ...item('buy','have'), need_restock:true }]
    expect(selectInventoryAttentionItems(items,today,{}).map(row=>row.item.id))
      .toEqual(['expired','today','soon','low','none','buy'])
  })
  it('按用户、物品和原因隔离，24 小时自动失效', () => {
    const values = new Map<string,string>()
    vi.stubGlobal('localStorage', { getItem: (key:string)=>values.get(key), setItem: (key:string,value:string)=>values.set(key,value) })
    const items = [item('milk','have',today)]
    const row = selectInventoryAttentionItems(items,today,{})[0]!
    snoozeInventoryAttention('a',row,100)
    const map = readInventorySnoozes('a',101)
    expect(selectInventoryAttentionItems(items,today,map,101)).toHaveLength(0)
    expect(selectInventoryAttentionItems(items,'2026-10-21',map,101)).toHaveLength(1)
    expect(readInventorySnoozes('b',101)).toEqual({})
    expect(readInventorySnoozes('a',86400100)).toEqual({})
  })
})
