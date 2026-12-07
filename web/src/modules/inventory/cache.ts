import type { Inventory, InventoryItem } from './api'

interface VersionedEntity {
  id: string
  version: number
}

const deletedCategoryVersions = new WeakMap<object, ReadonlyMap<string, number>>()

function latest<Entity extends VersionedEntity>(current: Entity | undefined, incoming: Entity): Entity {
  return current && current.version >= incoming.version ? current : incoming
}

function mergeEntities<Entity extends VersionedEntity>(
  current: Entity[],
  incoming: Entity[],
  merge: (previous: Entity | undefined, next: Entity) => Entity,
  retainMissing: boolean,
): Entity[] {
  const remaining = new Map(current.map(entity => [entity.id, entity]))
  const merged = incoming.map(entity => {
    const previous = remaining.get(entity.id)
    remaining.delete(entity.id)
    return merge(previous, entity)
  })
  return retainMissing ? [...merged, ...remaining.values()] : merged
}

function mergeItem(current: InventoryItem | undefined, incoming: InventoryItem): InventoryItem {
  if (!current) return incoming
  return {
    ...latest(current, incoming),
    batches: mergeEntities(current.batches, incoming.batches, latest, true),
  }
}

export function mergeInventory(
  current: Inventory | undefined,
  incoming: Partial<Inventory>,
  retainMissing = false,
): Inventory {
  const deleted = new Map(current ? deletedCategoryVersions.get(current) : undefined)
  for (const [id, version] of deletedCategoryVersions.get(incoming) ?? []) {
    deleted.set(id, Math.max(deleted.get(id) ?? 0, version))
  }
  const result: Inventory = {
    items: mergeEntities(current?.items ?? [], incoming.items ?? [], mergeItem, retainMissing),
    categories: mergeEntities(current?.categories ?? [], incoming.categories ?? [], latest, retainMissing)
      .filter(category => !deleted.has(category.id) || category.version > deleted.get(category.id)!),
  }
  if (deleted.size) deletedCategoryVersions.set(result, deleted)
  return result
}

export function removeInventoryCategory(current: Inventory | undefined, id: string, version: number): Inventory | undefined {
  if (!current) return current
  const deleted = new Map(deletedCategoryVersions.get(current))
  deleted.set(id, Math.max(deleted.get(id) ?? 0, version))
  const result = {
    ...current,
    categories: current.categories.filter(category => category.id !== id || category.version > version),
  }
  deletedCategoryVersions.set(result, deleted)
  return result
}
