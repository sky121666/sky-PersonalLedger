import { computed, type Ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import dayjs from 'dayjs'
import { useQueryIdentity } from '@/platform/query'
import { mergeUncategorizedStats, statisticsQueries, type CategoryStatItem, type TrendItem } from '@/modules/statistics'

export type SpendingView = 'categories' | 'week'
export interface SpendingState {
  month: string
  view: SpendingView
  phase: 'loading' | 'error' | 'ready'
  categories: CategoryStatItem[]
  remaining?: CategoryStatItem[]
  days: Array<{ date: string; expense: number; height: number }>
}

export function weekExpenses(today: string, items: TrendItem[]): SpendingState['days'] {
  const amounts = new Map(items.map(item => [item.date, item.expense]))
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = dayjs(today).subtract(6 - index, 'day').format('YYYY-MM-DD')
    return { date, expense: amounts.get(date) ?? 0 }
  })
  const max = Math.max(...days.map(day => day.expense))
  return days.map(day => ({ ...day, height: max > 0 ? day.expense / max * 100 : 0 }))
}

// A missing calendar day is zero only after all required months have loaded.
export function useHomeSpending(today: Ref<string>, view: () => SpendingView | undefined) {
  const identity = useQueryIdentity()
  const month = computed(() => today.value.slice(0, 7))
  const startMonth = computed(() => dayjs(today.value).subtract(6, 'day').format('YYYY-MM'))
  const active = computed(() => identity.value.userId !== null ? view() : undefined)
  const categories = useQuery(computed(() => ({
    ...statisticsQueries.categories(identity.value, month.value, 'expense'),
    enabled: active.value === 'categories',
  })))
  const trend = useQuery(computed(() => ({
    ...statisticsQueries.trend(identity.value, month.value), enabled: active.value === 'week',
  })))
  const acrossMonths = computed(() => startMonth.value !== month.value)
  const previous = useQuery(computed(() => ({
    ...statisticsQueries.trend(identity.value, startMonth.value),
    enabled: active.value === 'week' && acrossMonths.value,
  })))
  const queries = computed(() => active.value === 'categories' ? [categories]
    : active.value === 'week' ? (acrossMonths.value ? [trend, previous] : [trend]) : [])
  const state = computed<SpendingState | undefined>(() => {
    if (!active.value) return
    const phase = queries.value.some(q => q.isError.value) ? 'error'
      : queries.value.every(q => q.isSuccess.value) ? 'ready' : 'loading'
    const model: SpendingState = { view: active.value, month: month.value, phase, categories: [], days: [] }
    if (phase !== 'ready') return model
    if (active.value === 'week') {
      model.days = weekExpenses(today.value, [
        ...(acrossMonths.value ? previous.data.value?.items ?? [] : []), ...(trend.data.value?.items ?? []),
      ])
    } else if (categories.data.value) {
      const { items, total } = categories.data.value
      const sorted = [...mergeUncategorizedStats(items ?? [], total)].sort((a, b) => b.amount - a.amount)
      model.categories = sorted.slice(0, 4)
      model.remaining = sorted.slice(4)
    }
    return model
  })
  const reload = () => Promise.all(queries.value.map(q => q.refetch({ cancelRefetch: false })))
  return { state, reload }
}
