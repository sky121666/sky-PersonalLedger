import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { useQueryIdentity } from '@/platform/query'
import { reportQueries, statisticsQueries } from './queries'

export function useReportData(year: MaybeRefOrGetter<number>) {
  const identity = useQueryIdentity()
  const years = useQuery(computed(() => reportQueries.years(identity.value)))
  const yearly = useQuery(computed(() => reportQueries.year(identity.value, toValue(year))))
  const trend = useQuery(computed(() => statisticsQueries.assetTrend(identity.value, 12)))
  const report = computed(() => yearly.data.value ?? null)
  const assetTrendData = computed(() => trend.data.value?.items ?? [])
  const currentNetWorth = computed(() => trend.data.value?.current_net_worth)
  const assetTrendReady = computed(() => trend.data.value !== undefined)
  const availableYears = computed(() => [...new Set([...(years.data.value ?? []), toValue(year)])].sort((first, second) => second - first))
  const loading = computed(() => yearly.isPending.value || yearly.isFetching.value)
  const loadFailed = yearly.isError
  const assetTrendLoading = computed(() => trend.isPending.value || trend.isFetching.value)
  const assetTrendFailed = trend.isError
  const yearsFailed = years.isError
  const loadYears = () => years.refetch()
  const loadReport = () => yearly.refetch()
  const loadAssetTrend = () => trend.refetch()
  return {
    report, assetTrendData, currentNetWorth, availableYears, loading, loadFailed, yearsFailed, loadYears, loadReport,
    assetTrendReady, assetTrendLoading, assetTrendFailed, loadAssetTrend,
  }
}
