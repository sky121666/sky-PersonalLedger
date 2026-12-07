import { computed, effectScope, ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { currentQueryIdentity, invalidateLedgerChange } from '@/platform/query'
import { withBudgetQuery } from '@/modules/budgets/__tests__/queryContext'
import { deferred, flushWork } from '@/test/componentScript'
import { reportApi, statisticsApi, type OverviewResponse, type YearlyReport } from './api'
import { statisticsQueries } from './queries'
import { useStatisticsData } from './useStatisticsData'
import { useReportData } from './useReportData'

const scopes: ReturnType<typeof effectScope>[] = []
const overview: OverviewResponse = {
  income: 500, expense: 125, balance: 375, income_change: 0, expense_change: 0, daily_average: 4, transaction_count: 2,
}
const report: YearlyReport = {
  year: 2026, total_income: 500, total_expense: 125, net_savings: 375, savings_rate: 75,
  monthly_data: [], top_expenses: [], top_incomes: [], transaction_count: 2, average_expense: 10,
  average_income: 40, max_expense_month: '11月', min_expense_month: '10月', best_savings_month: '11月',
  max_single_expense: 100, max_expense_remark: '', active_days: 2, daily_avg_expense: 4,
}
beforeEach(() => {
  vi.spyOn(statisticsApi, 'getOverview').mockResolvedValue(overview)
  vi.spyOn(statisticsApi, 'getCategoryStats').mockResolvedValue({ total: 125, items: [{
    category_id: 'food', category_name: '餐饮', icon: 'utensils', color: '#007aff', amount: 125, count: 2, percentage: 100,
  }] })
  vi.spyOn(statisticsApi, 'getTrend').mockResolvedValue({ items: [], total_income: 500, total_expense: 125 })
  vi.spyOn(statisticsApi, 'getAssetTrend').mockResolvedValue({
    items: [], current_assets: 500, current_debts: 0, current_net_worth: 500,
  })
  vi.spyOn(reportApi, 'years').mockResolvedValue([2026])
  vi.spyOn(reportApi, 'year').mockResolvedValue(report)
})
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
})
function host<T>(run: () => T) {
  const scope = effectScope()
  scopes.push(scope)
  return withBudgetQuery(scope, run)
}

it('shares the overview read between monthly statistics and another consumer', async () => {
  const { state } = host(() => ({
    statistics: useStatisticsData(vi.fn(), ref('2026-11'), ref('expense')),
    overview: useQuery(computed(() => statisticsQueries.overview(currentQueryIdentity(), '2026-11'))),
  }))
  await flushWork()
  expect(state.statistics.overview.value?.expense).toBe(125)
  expect(state.overview.data.value?.expense).toBe(125)
  expect(statisticsApi.getOverview).toHaveBeenCalledTimes(1)
})

it('cancels a previous month without exposing its late totals or query identity', async () => {
  const pending = deferred<OverviewResponse>()
  vi.mocked(statisticsApi.getOverview).mockReturnValueOnce(pending.promise)
  const month = ref('2026-10')
  const { state } = host(() => useStatisticsData(vi.fn(), month, ref('expense')))
  const signal = vi.mocked(statisticsApi.getOverview).mock.calls[0]![1]!.signal as AbortSignal
  month.value = '2026-11'
  await flushWork()
  expect(signal.aborted).toBe(true)
  pending.resolve({ ...overview, expense: 999 })
  await flushWork()
  expect(state.overview.value?.expense).toBe(125)
  expect(state.dataQueryKey.value).toBe('2026-11:expense')
})

it('refreshes the available years from transaction invalidation without a global revision watcher', async () => {
  const { state, client } = host(() => useReportData(ref(2026)))
  await flushWork()
  vi.mocked(reportApi.years).mockResolvedValueOnce([2026, 2020])
  await invalidateLedgerChange(client, currentQueryIdentity(), { kind: 'transaction', months: ['2020-11'] })
  await flushWork()
  expect(state.availableYears.value).toEqual([2026, 2020])
})

it('does not show another year when a newly selected report fails and keeps asset failure local', async () => {
  const year = ref(2026)
  const { state } = host(() => useReportData(year))
  await flushWork()
  expect(state.report.value?.year).toBe(2026)
  vi.mocked(reportApi.year).mockRejectedValueOnce(Error('year unavailable'))
  year.value = 2025
  await flushWork()
  expect(state.report.value).toBeNull()
  expect(state.loadFailed.value).toBe(true)
  vi.mocked(reportApi.year).mockResolvedValueOnce({ ...report, year: 2025 })
  vi.mocked(statisticsApi.getAssetTrend).mockRejectedValueOnce(Error('trend unavailable'))
  await state.loadReport()
  expect(state.loadAssetTrend).toBeTypeOf('function')
  await state.loadAssetTrend()
  expect(state.report.value?.year).toBe(2025)
  expect(state.loadFailed.value).toBe(false)
  expect(state.assetTrendFailed.value).toBe(true)
})

it('keeps a successful report ready while the independent asset trend is still loading', async () => {
  const pending = deferred<Awaited<ReturnType<typeof statisticsApi.getAssetTrend>>>()
  vi.mocked(statisticsApi.getAssetTrend).mockReturnValueOnce(pending.promise)
  const { state } = host(() => useReportData(ref(2026)))
  await flushWork()
  expect(state.report.value?.net_savings).toBe(375)
  expect(state.loading.value).toBe(false)
  expect(state.assetTrendLoading.value).toBe(true)
  pending.resolve({ items: [], current_assets: 0, current_debts: 0, current_net_worth: 0 })
  await flushWork()
  expect(state.currentNetWorth.value).toBe(0)
})

it('retains a report from the same year after a failed refresh and retries the asset region independently', async () => {
  const { state } = host(() => useReportData(ref(2026)))
  await flushWork()
  vi.mocked(reportApi.year).mockRejectedValueOnce(Error('report unavailable'))
  await state.loadReport()
  expect(state.report.value?.year).toBe(2026)
  expect(state.loadFailed.value).toBe(true)
  vi.mocked(statisticsApi.getAssetTrend).mockRejectedValueOnce(Error('trend unavailable'))
  expect(state.loadAssetTrend).toBeTypeOf('function')
  await state.loadAssetTrend()
  expect(state.currentNetWorth.value).toBe(500)
  expect(state.assetTrendFailed.value).toBe(true)
  vi.mocked(statisticsApi.getAssetTrend).mockResolvedValueOnce({
    items: [], current_assets: 600, current_debts: 0, current_net_worth: 600,
  })
  await state.loadAssetTrend()
  expect(state.currentNetWorth.value).toBe(600)
  expect(state.assetTrendFailed.value).toBe(false)
  expect(state.report.value?.year).toBe(2026)
  expect(state.loadFailed.value).toBe(true)
  expect(reportApi.year).toHaveBeenCalledTimes(2)
})
