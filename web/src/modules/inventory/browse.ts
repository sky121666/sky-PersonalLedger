import type { InventoryItem, ItemCategory } from './api'

export function activeCategories(categories: ItemCategory[]) {
  return categories.filter(c => !c.archived && (!c.parent_id || categories.some(p => p.id === c.parent_id && !p.archived)))
}
export function categoryPath(categories: ItemCategory[], id: string | null) {
  const category = categories.find(c => c.id === id)
  if (!category) return '未分类'
  const parent = categories.find(c => c.id === category.parent_id)
  return parent ? `${parent.name} / ${category.name}` : category.name
}
export function categoryScope(categories: ItemCategory[], id: string) {
  if (!id) return { status: 'all' as const }
  const category = categories.find(c => c.id === id)
  if (!category) return { status: 'unavailable' as const }
  // Archived categories retain their historical items; only selection excludes them.
  return { status: 'selected' as const, ids: new Set([id, ...categories.filter(c => c.parent_id === id).map(c => c.id)]) }
}
export function browseItems(items: InventoryItem[], categories: ItemCategory[], options: { category: string; location: string; query: string; archived: boolean; medicines: boolean; restock?: boolean }) {
  const scope = categoryScope(categories, options.category)
  if (scope.status === 'unavailable') return []
  return items.filter(i => options.restock ? !i.archived && i.need_restock : i.archived === options.archived)
    .filter(i => !options.medicines || categories.some(c => c.id === i.category_id && c.kind === 'medicine'))
    .filter(i => scope.status === 'all' || (i.category_id !== null && scope.ids.has(i.category_id)))
    .filter(i => `${i.name} ${i.spec} ${i.barcode ?? ''}`.toLocaleLowerCase().includes(options.query.trim().toLocaleLowerCase()))
    .map(i => options.location ? { ...i, batches: i.batches.filter(b => b.location === options.location) } : i)
    .filter(i => !options.location || i.batches.length > 0)
}
