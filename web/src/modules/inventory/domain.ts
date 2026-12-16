import type { Appearance, InventoryItem, ItemCategory, StockStatus } from './api'
export const statusLabels: Record<StockStatus, string> = { have: '有', low: '少量', none: '用完', unknown: '不确定' }
export function stockSummary(item: InventoryItem): StockStatus {
  for (const status of ['have', 'low', 'unknown'] as const) if (item.batches.some(b => b.status === status)) return status
  return 'none'
}
export function day(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const time = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN
}
export function expiryState(date: string, today: string): 'undated' | 'expired' | 'soon' | 'later' {
  const delta = (day(date) - day(today)) / 86400000
  return !Number.isFinite(delta) ? 'undated' : delta < 0 ? 'expired' : delta <= 7 ? 'soon' : 'later'
}
export function resolveAppearance(item: Pick<InventoryItem, 'category_id' | 'appearance'>, categories: ItemCategory[]): Appearance {
  if (item.appearance) return item.appearance
  let id = item.category_id
  const seen = new Set<string>()
  while (id && !seen.has(id)) {
    seen.add(id)
    const category = categories.find(c => c.id === id)
    if (category?.appearance) return category.appearance
    id = category?.parent_id ?? null
  }
  return { kind: 'emoji', value: '📦', color: '#007aff' }
}
