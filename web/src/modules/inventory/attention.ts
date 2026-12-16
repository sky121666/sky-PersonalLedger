import type { InventoryItem, StockBatch } from './api'
import { expiryState } from './domain'

export type SnoozedMap = Record<string, number>
export interface InventoryAttention {
  item: InventoryItem
  batch?: StockBatch
  reasonKey: string
  label: string
  priority: number
}
export function attentionKey({ item, reasonKey }: InventoryAttention) {
  return JSON.stringify([item.id, reasonKey])
}

export function selectInventoryAttentionItems(items: InventoryItem[], today: string, snoozedMap: SnoozedMap, now = Date.now()) {
  const rows: InventoryAttention[] = []
  for (const item of items) {
    if (item.archived) continue
    const active = item.batches.filter(b => b.status !== 'none')
    const low = active.find(b => b.status === 'low')
    const dated = active.filter(b => ['expired', 'soon'].includes(expiryState(b.expires_on, today)))
      .sort((a,b) => a.expires_on.localeCompare(b.expires_on))
    // Surface one actionable reason per item, with the earliest batch first.
    const batch = dated[0]
    let row: InventoryAttention
    if (batch) {
      const expired = batch.expires_on < today
      row = { item, batch, reasonKey: [expired ? 'expired' : 'soon', batch.id, batch.expires_on].join(':'),
        label: expired ? '已过期' : '7 天内到期', priority: expired ? 0 : 1 }
    } else if (item.need_restock || low || (item.batches.length && !active.length)) {
      const reasonKey = item.need_restock ? 'restock' : low ? 'low:' + low.id : 'none'
      row = { item, batch: low ?? (active.length === 1 ? active[0] : undefined), reasonKey,
        label: item.need_restock ? '待买' : low ? '余量少' : '已用完', priority: 2 }
    } else continue
    if ((snoozedMap[attentionKey(row)] ?? 0) <= now) rows.push(row)
  }
  return rows.sort((a,b) => a.priority - b.priority || (a.batch?.expires_on ?? '').localeCompare(b.batch?.expires_on ?? ''))
}

const storageKey = (owner: string) => 'personal-ledger:inventory-snooze:v1:' + encodeURIComponent(owner)
export function readInventorySnoozes(owner: string, now = Date.now()): SnoozedMap {
  if (!owner) return {}
  try {
    const entries = Object.entries(JSON.parse(localStorage.getItem(storageKey(owner)) ?? '{}'))
    return Object.fromEntries(entries.filter((entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > now))
  } catch { return {} }
}
export function snoozeInventoryAttention(owner: string, row: InventoryAttention, now = Date.now()) {
  if (!owner) throw Error('请先确认当前用户')
  const next = { ...readInventorySnoozes(owner, now), [attentionKey(row)]: now + 86400000 }
  localStorage.setItem(storageKey(owner), JSON.stringify(next))
  return next
}
