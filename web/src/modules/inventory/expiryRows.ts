import type { InventoryItem } from './api'
import { expiryState } from './domain'

// Both the list and the filter preview receive already-scoped item batches.
export function selectExpiryRows(items: InventoryItem[], today: string, state: string) {
  return items.flatMap(item => item.batches
    .filter(batch => batch.status !== 'none')
    .map(batch => ({ item, batch, state: expiryState(batch.expires_on, today) })))
    .filter(row => row.state === state)
    .sort((a, b) => a.batch.expires_on.localeCompare(b.batch.expires_on))
}
