import { describe, expect, it } from 'vitest'
import type { InventoryItem, ItemCategory } from './api'
import { expiryState, resolveAppearance, stockSummary } from './domain'
const item = { category_id: 'child', appearance: null, batches: [{ status: 'none' }, { status: 'unknown' }] } as InventoryItem
const categories = [{ id: 'root', parent_id: null, appearance: { kind: 'emoji', value: '🥬', color: '#007aff' } }, { id: 'child', parent_id: 'root', appearance: null }] as ItemCategory[]
describe('库存展示规则', () => {
  it('不把尚未确认的批次误报为用完', () => { expect(stockSummary(item)).toBe('unknown') })
  it('有库存优先，但不会把过期批次改成用完', () => {
    expect(stockSummary({ ...item, batches: [{ status: 'have', expires_on: '2026-01-01' }] } as InventoryItem)).toBe('have')
    expect(stockSummary({ ...item, batches: [{ status: 'low' }, { status: 'none' }] } as InventoryItem)).toBe('low')
  })
  it('用日历日期区分过期、临期边界和未填写', () => {
    expect(expiryState('2026-10-25', '2026-10-26')).toBe('expired')
    expect(expiryState('2026-10-26', '2026-10-26')).toBe('soon')
    expect(expiryState('2026-11-02', '2026-10-26')).toBe('soon')
    expect(expiryState('2026-11-03', '2026-10-26')).toBe('later')
    expect(expiryState('', '2026-10-26')).toBe('undated')
    expect(expiryState('2026-02-30', '2026-10-26')).toBe('undated')
  })
  it('继承父分类，但不覆盖自定义外观', () => {
    expect(resolveAppearance(item, categories).value).toBe('🥬')
    expect(resolveAppearance({ ...item, appearance: { kind: 'icon', value: 'mdi:carrot', color: '#123456' } }, categories).value).toBe('mdi:carrot')
  })
  it('归档分类仍能解析历史外观，无引用则回退', () => {
    expect(resolveAppearance(item, categories.map(c => ({ ...c, archived: true }))).value).toBe('🥬')
    expect(resolveAppearance({ ...item, category_id: 'missing' }, categories).value).toBe('📦')
  })
})
