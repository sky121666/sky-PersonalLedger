import dayjs from 'dayjs'
import type { CategoryStatItem, TrendItem } from './api'

// Legacy NULL and empty category IDs are separate SQL groups but the same
// uncategorized filter. Combine only those presentation rows, never stored data.
export function mergeUncategorizedStats(items: CategoryStatItem[], total: number): CategoryStatItem[] {
  const unclassified = items.filter(item => !item.category_id)
  if (unclassified.length < 2) return items
  const amount = unclassified.reduce((cents, item) => cents + Math.round(item.amount * 100), 0) / 100
  const merged = { ...unclassified[0]!, category_id: '', amount,
    count: unclassified.reduce((count, item) => count + item.count, 0),
    percentage: total > 0 ? Math.round(amount / total * 10000) / 100 : 0,
  }
  let added = false
  return items.flatMap(item => {
    if (item.category_id) return [item]
    if (added) return []
    added = true
    return [merged]
  })
}

export function calendarTrend(records: TrendItem[], selectedMonth: string, today: string): TrendItem[] {
  const month = dayjs(selectedMonth)
  const current = dayjs(today)
  const recorded = new Map(records.map(item => [item.date, item]))
  const lastRecorded = Math.max(0, ...records.map(item => dayjs(item.date).date()))
  const days = selectedMonth === current.format('YYYY-MM')
    ? Math.min(month.daysInMonth(), Math.max(current.date(), lastRecorded))
    : month.daysInMonth()
  // The API groups recorded days only; absent days have no recorded cash flow.
  return Array.from({ length: days }, (_, index) => {
    const date = month.date(index + 1).format('YYYY-MM-DD')
    return recorded.get(date) ?? { date, income: 0, expense: 0, balance: 0 }
  })
}

export function categoryGradient(items: Pick<CategoryStatItem, 'color' | 'percentage'>[]) {
  if (!items.length) return 'conic-gradient(var(--ledger-line) 0% 100%)'
  const sectors: { color: string; start: number; end: number }[] = []
  let accumulated = 0
  items.forEach(item => {
    const start = accumulated
    accumulated += item.percentage
    const color = item.color || 'var(--ledger-text-secondary)'
    const previous = sectors[sectors.length - 1]
    // Bound CSS stops for long histories without merging financial rows.
    if (previous?.color === color) previous.end = accumulated
    else sectors.push({ color, start, end: accumulated })
  })
  return `conic-gradient(${sectors.map(sector => `${sector.color} ${sector.start}% ${sector.end}%`).join(', ')})`
}
