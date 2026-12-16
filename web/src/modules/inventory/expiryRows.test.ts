import { describe, expect, it } from 'vitest'
import type { InventoryItem, StockBatch } from './api'
import { selectExpiryRows } from './expiryRows'

const batch = (id: string, expires_on: string, status: StockBatch['status'] = 'have'): StockBatch =>
  ({ id, item_id: 'milk', location: '冷藏', status, expires_on, quantity: null, unit: '', opened_on: '', confirmed_on: '', version: 1 })
const item = (id: string, batches: StockBatch[]): InventoryItem =>
  ({ id, name: id, spec: '', category_id: null, appearance: null, archived: false, version: 1, batches, barcode: '', need_restock: false, created_at: '', updated_at: '' })

describe('expiry list and filter preview share the same batch selection', () => {
  it('counts batches, excludes used-up stock, and sorts the current scope by expiry', () => {
    const milk = item('milk', [
      batch('later', '2026-11-01'), batch('gone', '2026-10-28', 'none'),
      batch('today', '2026-10-28', 'low'), batch('unknown', '2026-10-29', 'unknown'),
    ])
    const original = JSON.stringify(milk)
    const rows = selectExpiryRows([milk], '2026-10-28', 'soon')
    expect(rows.map(row => row.batch.id)).toEqual(['today', 'unknown', 'later'])
    expect(rows.every(row => row.item === milk && row.state === 'soon')).toBe(true)
    expect(JSON.stringify(milk)).toBe(original)
  })
  it('keeps expired, undated and later scopes separate without restoring filtered-out batches', () => {
    const filtered = item('filtered', [
      batch('expired', '2026-10-27'), batch('undated', ''), batch('invalid', '2026-02-30'),
      batch('later', '2026-11-05'), batch('used', '2026-10-27', 'none'),
    ])
    expect(selectExpiryRows([filtered], '2026-10-28', 'expired').map(row => row.batch.id)).toEqual(['expired'])
    expect(selectExpiryRows([filtered], '2026-10-28', 'undated').map(row => row.batch.id)).toEqual(['undated', 'invalid'])
    expect(selectExpiryRows([filtered], '2026-10-28', 'later').map(row => row.batch.id)).toEqual(['later'])
    expect(selectExpiryRows([], '2026-10-28', 'soon')).toEqual([])
  })
})
