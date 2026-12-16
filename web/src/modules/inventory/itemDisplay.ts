import type { InventoryItem } from './api'
import { day, expiryState } from './domain'

export function batchExpiryLabel(expiresOn: string, today: string) {
  const state = expiryState(expiresOn, today)
  return state === 'undated' ? '未填写到期日' : `${expiresOn} ${state === 'expired' ? '已过期' : state === 'soon' ? '到期' : ''}`
}

export function rowExpiry(item: InventoryItem, today: string) {
  const dates = item.batches
    .filter(batch => batch.status !== 'none' && ['expired', 'soon'].includes(expiryState(batch.expires_on, today)))
    .map(batch => batch.expires_on)
    .sort()
  if (!dates[0]) return null
  const state = expiryState(dates[0], today)
  const days = Math.round((Date.parse(dates[0] + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000)
  return { state, label: state === 'expired' ? '已过期' : days === 0 ? '今天到期' : days === 1 ? '明天到期' : `${days}天后到期` }
}

export function rowLocation(item: InventoryItem) {
  const names = [...new Set(item.batches.map(batch => batch.location).filter(Boolean))]
  return names.length > 1 ? `${names[0]}等${names.length}处` : names[0] || '未设位置'
}

export function matchExistingInventoryItem(items: InventoryItem[], input: Pick<InventoryItem, 'barcode' | 'name'>) {
  const barcode = input.barcode.trim()
  const name = input.name.trim().toLocaleLowerCase()
  const byCode = barcode && items.find(i => !i.archived && i.barcode?.trim() === barcode)
  if (byCode) return { item: byCode, reason: 'barcode' as const }
  const byName = name && items.find(i => !i.archived && i.name.trim().toLocaleLowerCase() === name)
  return byName ? { item: byName, reason: 'name' as const } : null
}

export function formatBatchQuantity(quantity: number | null, unit: string) {
  return quantity == null || !Number.isFinite(quantity) || quantity <= 0 ? '' : [quantity, unit?.trim()].filter(Boolean).join(' ')
}

export function formatOpenedDays(openedOn: string, today: string) {
  const days = (day(today) - day(openedOn)) / 86400000
  if (!Number.isFinite(days)) return ''
  return days < 0 ? openedOn : days === 0 ? '今天开封' : `已开封 ${days} 天`
}
