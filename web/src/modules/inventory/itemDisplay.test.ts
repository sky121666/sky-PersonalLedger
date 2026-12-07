import { describe, expect, it } from 'vitest'
import type { InventoryItem } from './api'
import { rowExpiry, rowLocation } from './itemDisplay'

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
