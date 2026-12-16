import { describe, expect, it } from 'vitest'
import type { InventoryItem } from './api'
import { matchExistingInventoryItem, formatBatchQuantity, formatOpenedDays, rowExpiry, rowLocation } from './itemDisplay'

describe('inventory list display', () => {
  it('ignores empty batches and shows the earliest remaining expiry', () => {
    const item = { batches: [
      { status: 'none', expires_on: '2026-10-20', location: '冰箱' },
      { status: 'have', expires_on: '2026-10-29', location: '冰箱' },
      { status: 'low', expires_on: '2026-10-28', location: '储物柜' },
    ] } as InventoryItem
    expect(rowExpiry(item, '2026-10-28')).toEqual({ state: 'soon', label: '今天到期' })
    expect(rowLocation(item)).toBe('冰箱等2处')
  })
  it('handles missing and expired dates and locations', () => {
    expect(rowExpiry({ batches: [] } as unknown as InventoryItem, '2026-10-28')).toBeNull()
    expect(rowLocation({ batches: [] } as unknown as InventoryItem)).toBe('未设位置')
    expect(rowExpiry({ batches: [{ status: 'have', expires_on: '2026-10-27' }] } as InventoryItem, '2026-10-28')?.label).toBe('已过期')
  })
})

it('prefers exact trimmed barcodes over names and ignores archived or empty matches', () => {
  const items = [{ name: 'Milk', barcode: '001', archived: true },
    { name: ' MILK ', barcode: '' }, { name: '牛奶', barcode: ' 001 ' }] as InventoryItem[]
  expect(matchExistingInventoryItem(items, { name: 'milk', barcode: '001 ' })).toEqual({ item: items[2], reason: 'barcode' })
  expect(matchExistingInventoryItem(items, { name: ' milk', barcode: '' })).toEqual({ item: items[1], reason: 'name' })
  expect(matchExistingInventoryItem(items, { name: '', barcode: ' ' })).toBeNull()
})
it('formats optional quantities and calendar days', () => {
  expect([null, -1, 0, 2, 1.5].map(q => formatBatchQuantity(q, '盒'))).toEqual(['','','','2 盒','1.5 盒'])
  expect(formatBatchQuantity(1.5, '')).toBe('1.5')
  expect(['', '2025-02-29', '2024-02-28', '2024-03-01', '2024-03-02'].map(d => formatOpenedDays(d, '2024-03-01')))
    .toEqual(['', '', '已开封 2 天', '今天开封', '2024-03-02'])
})
