import { effectScope, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { withBudgetQuery } from '@/modules/budgets/__tests__/queryContext'
import { flushWork } from '@/test/componentScript'
import { statisticsApi, type TrendItem } from './api'
import { useSamePeriodComparison } from './useSamePeriodComparison'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
})
function host<T>(run: () => T) {
  const scope = effectScope()
  scopes.push(scope)
  return withBudgetQuery(scope, run)
}
const row = (date: string, expense: number): TrendItem => ({ date, income: 0, expense, balance: -expense })

it('cuts both months at the same day count and never reads the whole-month expense_change', async () => {
  const overview = vi.spyOn(statisticsApi, 'getOverview').mockResolvedValue({
    income: 0, expense: 999, balance: -999, income_change: 0, expense_change: -0.9, daily_average: 0, transaction_count: 0,
  })
  vi.spyOn(statisticsApi, 'getTrend').mockImplementation(async month => ({
    items: month === '2026-10'
      ? [row('2026-10-05', 100), row('2026-10-30', 50), row('2026-10-31', 999)]
      : [],
    total_income: 0, total_expense: 0,
  }))
  const current = ref<TrendItem[]>([row('2026-11-05', 20), row('2026-11-30', 10)])
  const { state } = host(() => ({
    comparison: useSamePeriodComparison(ref('2026-11'), current, ref(true)).comparison,
  }))
  await flushWork()
  expect(state.comparison.value).toMatchObject({ cutoffDay: 30, currentExpense: 30, previousExpense: 150, percent: -80 })
  expect(statisticsApi.getTrend).toHaveBeenCalledWith('2026-10', expect.anything())
  expect(overview).not.toHaveBeenCalled()
})

it('hides the comparison until the current month is ready', async () => {
  vi.spyOn(statisticsApi, 'getTrend').mockResolvedValue({ items: [row('2026-10-05', 10)], total_income: 0, total_expense: 0 })
  const { state } = host(() => ({
    comparison: useSamePeriodComparison(ref('2026-11'), ref([row('2026-11-05', 20)]), ref(false)).comparison,
  }))
  await flushWork()
  expect(state.comparison.value).toBeNull()
})

it('caps the cutoff at the previous month length and reports an exact zero change', async () => {
  vi.spyOn(statisticsApi, 'getTrend').mockImplementation(async month => ({
    items: month === '2026-02' ? [row('2026-02-28', 10)] : [],
    total_income: 0, total_expense: 0,
  }))
  const { state } = host(() => ({
    comparison: useSamePeriodComparison(ref('2026-03'), ref([row('2026-03-28', 10), row('2026-03-30', 999)]), ref(true)).comparison,
  }))
  await flushWork()
  expect(state.comparison.value).toMatchObject({ cutoffDay: 28, currentExpense: 10, previousExpense: 10, percent: 0 })
})

it('does not report an expired previous result or rows from another month', async () => {
  vi.spyOn(statisticsApi, 'getTrend').mockResolvedValue({ items: [row('2026-09-05', 10)], total_income: 0, total_expense: 0 })
  const stale = host(() => ({
    comparison: useSamePeriodComparison(ref('2026-11'), ref([row('2026-11-05', 10)]), ref(true)).comparison,
  }))
  await flushWork()
  expect(stale.state.comparison.value).toBeNull()

  vi.spyOn(statisticsApi, 'getTrend').mockResolvedValue({ items: [row('2026-10-05', 10)], total_income: 0, total_expense: 0 })
  const foreign = host(() => ({
    comparison: useSamePeriodComparison(ref('2026-11'), ref([row('2026-10-05', 10)]), ref(true)).comparison,
  }))
  await flushWork()
  expect(foreign.state.comparison.value).toBeNull()
})

it('hides the comparison when the previous month is empty or fails without a blocking error', async () => {
  vi.spyOn(statisticsApi, 'getTrend').mockResolvedValue({ items: [], total_income: 0, total_expense: 0 })
  const empty = host(() => ({
    comparison: useSamePeriodComparison(ref('2026-11'), ref([row('2026-11-05', 20)]), ref(true)).comparison,
  }))
  await flushWork()
  expect(empty.state.comparison.value).toBeNull()

  vi.spyOn(statisticsApi, 'getTrend').mockRejectedValue(Error('unavailable'))
  const failed = host(() => ({
    comparison: useSamePeriodComparison(ref('2026-09'), ref([row('2026-09-05', 20)]), ref(true)).comparison,
  }))
  await flushWork()
  expect(failed.state.comparison.value).toBeNull()
})
