import dayjs from 'dayjs'
import type { CategoryStatItem, TrendItem } from './api'

// Legacy NULL and empty category IDs are separate SQL groups but the same
// uncategorized filter. Combine only those presentation rows, never stored data.
export function mergeUncategorizedStats(items: CategoryStatItem[], total: number): CategoryStatItem[] {
  const unclassified = items.filter(item => !item.category_id)
  if (!unclassified.length) return items
  if (unclassified.length === 1) return items.map(item => item.category_id == null ? { ...item, category_id: '' } : item)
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

// One day-count cutoff is applied to both months. A past month is complete,
// while the current calendar month is only read through today. The cutoff is
// then capped at the previous month's length so both sides refer to the same
// real day (March 31 compares through February 28, not a non-existent 31st).
export function samePeriodCutoff(selectedMonth: string, today: string, previousMonth?: string): number {
  const current = dayjs(today)
  const selected = dayjs(selectedMonth)
  const selectedCutoff = selectedMonth === current.format('YYYY-MM')
    ? current.date()
    : selected.daysInMonth()
  return previousMonth ? Math.min(selectedCutoff, dayjs(previousMonth).daysInMonth()) : selectedCutoff
}

// Sum in integer cents so yuan floats such as 0.1 + 0.2 stay exact. Rows from
// another month, malformed days and non-finite amounts carry no cash flow here
// and must never be reported as part of the comparison.
export function expenseThroughDay(items: TrendItem[], cutoffDay: number, month?: string): number {
  const cents = items.reduce((total, item) => {
    const day = Number(item.date.slice(-2))
    if (!Number.isInteger(day) || day < 1 || day > cutoffDay) return total
    if (month && item.date.slice(0, 7) !== month) return total
    if (!Number.isFinite(item.expense)) return total
    return total + Math.round(item.expense * 100)
  }, 0)
  return cents / 100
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
