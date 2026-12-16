import { computed, type Ref } from 'vue'
import dayjs from 'dayjs'
import { useQuery } from '@tanstack/vue-query'
import { useQueryIdentity } from '@/platform/query'
import type { TrendItem } from './api'
import { expenseThroughDay, samePeriodCutoff } from './chartDisplay'
import { statisticsQueries } from './queries'

export interface SamePeriodComparison {
  cutoffDay: number
  currentExpense: number
  previousExpense: number
  percent: number | null
}

// Expense-only, same-day-count comparison. It deliberately ignores the
// overview's expense_change, which compares against a whole previous month.
export function useSamePeriodComparison(
  selectedMonth: Ref<string>,
  currentTrend: Ref<TrendItem[]>,
  currentReady: Ref<boolean>,
) {
  const identity = useQueryIdentity()
  const previousMonth = computed(() => dayjs(selectedMonth.value).subtract(1, 'month').format('YYYY-MM'))
  // A failed or missing previous month only hides the comparison; it never
  // joins the main statistics' loading/error state.
  const previousQuery = useQuery(computed(() => statisticsQueries.trend(identity.value, previousMonth.value)))
  const comparison = computed<SamePeriodComparison | null>(() => {
    if (!currentReady.value || !currentTrend.value.length || previousQuery.isError.value) return null
    const previous = previousQuery.data.value
    if (!previous?.items?.length) return null
    const month = selectedMonth.value
    const previousMonthValue = previousMonth.value
    // An empty, failed or expired previous-month result must not be reported.
    // Rows are matched to the month they belong to, so a late result from a
    // different month cannot leak into the comparison after a month switch.
    const hasRows = (items: TrendItem[], expected: string) => items.some(item => item.date.startsWith(expected))
    if (!hasRows(currentTrend.value, month) || !hasRows(previous.items, previousMonthValue)) return null
    const cutoffDay = samePeriodCutoff(month, dayjs().format('YYYY-MM-DD'), previousMonthValue)
    const currentExpense = expenseThroughDay(currentTrend.value, cutoffDay, month)
    const previousExpense = expenseThroughDay(previous.items, cutoffDay, previousMonthValue)
    const percent = previousExpense > 0
      ? Math.round((currentExpense - previousExpense) / previousExpense * 1000) / 10
      : null
    return { cutoffDay, currentExpense, previousExpense, percent }
  })
  return { comparison, previousMonth }
}
