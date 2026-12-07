import { computed, watch, type Ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { useQueryIdentity } from '@/platform/query'
import { toast } from '@/composables/useToast'
import { mergeUncategorizedStats } from './chartDisplay'
import { statisticsQueries } from './queries'

// Requests belong to the current month and type; stale responses cannot replace it.
export function useStatisticsData(onQueryChange: () => void, selectedMonth: Ref<string>, statsType: Ref<'expense' | 'income'>) {
  const identity = useQueryIdentity()
  const overviewQuery = useQuery(computed(() => statisticsQueries.overview(identity.value, selectedMonth.value)))
  const categoriesQuery = useQuery(computed(() => statisticsQueries.categories(identity.value, selectedMonth.value, statsType.value)))
  const trendQuery = useQuery(computed(() => statisticsQueries.trend(identity.value, selectedMonth.value)))
  const queries = [overviewQuery, categoriesQuery, trendQuery]
  const ready = computed(() => queries.every(query => query.data.value !== undefined))
  const overview = computed(() => ready.value ? overviewQuery.data.value! : null)
  const categoryStats = computed(() => {
    const categories = ready.value ? categoriesQuery.data.value : undefined
    return categories ? [...mergeUncategorizedStats(categories.items, categories.total)].sort((first, second) => second.amount - first.amount) : []
  })
  const trendData = computed(() => ready.value ? trendQuery.data.value?.items ?? [] : [])
  const loading = computed(() => queries.some(query => query.isPending.value || query.isFetching.value))
  const loadFailed = computed(() => queries.some(query => query.isError.value))
  const dataQueryKey = computed(() => ready.value ? `${selectedMonth.value}:${statsType.value}` : '')
  watch([identity, selectedMonth, statsType, loading], onQueryChange, { flush: 'sync' })
  watch(computed(() => queries.find(query => query.isError.value)?.error.value), error => { if (error) toast.error('加载统计数据失败') })
  const loadData = () => Promise.all(queries.map(query => query.refetch()))
  return { overview, categoryStats, trendData, selectedMonth, statsType, loading, dataQueryKey, loadFailed, loadData }
}
