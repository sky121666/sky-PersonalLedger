// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { createLedgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { deferred } from '@/test/componentScript'
import { reportApi, statisticsApi, type YearlyReport } from '../api'
import { provideStatisticsReadingPosition } from '../useStatisticsReadingPosition'
import StatisticsPage from './StatisticsPage.vue'
import ReportPage from './ReportPage.vue'

const disposals: (() => void)[] = []
const report: YearlyReport = {
  year: 2026, total_income: 500, total_expense: 125, net_savings: 375, savings_rate: 75,
  monthly_data: [], top_expenses: [], top_incomes: [], transaction_count: 2, average_expense: 10,
  average_income: 40, max_expense_month: '11月', min_expense_month: '10月', best_savings_month: '11月',
  max_single_expense: 100, max_expense_remark: '', active_days: 2, daily_avg_expense: 4,
}

beforeEach(() => {
  bindSessionPort({
    accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(reportApi, 'years').mockResolvedValue([2026, 2025])
  vi.spyOn(reportApi, 'year').mockResolvedValue(report)
  vi.spyOn(statisticsApi, 'getAssetTrend').mockResolvedValue({
    items: [{ month: '2026-10', total_assets: 500, total_debts: 100, net_worth: 400, month_income: 0, month_expense: 0 }],
    current_assets: 500, current_debts: 100, current_net_worth: 400,
  })
  vi.spyOn(statisticsApi, 'getOverview').mockResolvedValue({
    income: 0, expense: 0, balance: 0, income_change: 0, expense_change: 0, daily_average: 0, transaction_count: 0,
  })
  vi.spyOn(statisticsApi, 'getCategoryStats').mockResolvedValue({ total: 0, items: [] })
  vi.spyOn(statisticsApi, 'getTrend').mockResolvedValue({ items: [], total_income: 0, total_expense: 0 })
})

afterEach(async () => {
  disposals.splice(0).forEach(dispose => dispose())
  await flushPromises()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

async function page(path: string) {
  const client = createLedgerQueryClient()
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/statistics', component: StatisticsPage },
    { path: '/report', component: ReportPage },
  ] })
  await router.push(path)
  const view = mount(defineComponent({
    setup() {
      provideStatisticsReadingPosition()
      return () => h(DesignSystemProvider, null, { default: () => h(RouterView) })
    },
  }), { attachTo: document.body, global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { view.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  return { view, router }
}

it('binds the historical monthly summary and empty states to the route month without changing valid zero totals', async () => {
  const { view } = await page('/statistics?month=2026-10')
  expect(view.get('.finance-context').text()).toBe('2026年10月')
  expect(view.get('.statistics-summary').text()).toContain('所选月总支出')
  expect(view.get('.statistics-summary').text()).toContain('¥0.00')
  expect(view.text()).not.toContain('本月')
  expect(view.text()).toContain('2026年10月暂无支出数据')
  expect(view.find('[data-trend-day]').exists()).toBe(false)
})

it('keeps the report visible during an independent trend load and confines its failure and retry to the trend region', async () => {
  const pending = deferred<Awaited<ReturnType<typeof statisticsApi.getAssetTrend>>>()
  vi.mocked(statisticsApi.getAssetTrend).mockReturnValueOnce(pending.promise)
  const { view } = await page('/report')
  expect(view.get('.report-summary').text()).toContain('¥375.00')
  expect(view.get('[aria-label="账户净值走势"]').text()).toContain('正在加载账户净值走势')
  pending.reject(Error('trend unavailable'))
  await flushPromises()
  const region = view.get('[aria-label="账户净值走势"]')
  expect(region.get('[role="alert"]').text()).toContain('账户净值走势加载失败')
  expect(region.find('.report-empty').exists()).toBe(false)
  expect(view.text()).not.toContain('年报告加载失败')
  await region.get('button').trigger('click')
  await flushPromises()
  expect(region.find('[role="alert"]').exists()).toBe(false)
  expect(region.get('.report-asset-value').text()).toContain('¥400.00')
  expect(view.get('.report-summary').text()).toContain('¥375.00')
  expect(reportApi.year).toHaveBeenCalledTimes(1)
})

it('keeps the independent trend readable when switching to an unavailable report year', async () => {
  const { view } = await page('/report')
  vi.mocked(reportApi.year).mockRejectedValueOnce(Error('year unavailable'))
  await view.get('select[aria-label="报告年份"]').setValue('2025')
  await flushPromises()
  expect(view.text()).toContain('2025 年报告加载失败')
  expect(view.find('.report-summary').exists()).toBe(false)
  expect(view.get('[aria-label="账户净值走势"]').get('.report-asset-value').text()).toContain('¥400.00')
  expect(statisticsApi.getAssetTrend).toHaveBeenCalledTimes(1)
})

it('keeps server annual averages and omits monthly comparisons when only one month has amounts', async () => {
  vi.mocked(reportApi.year).mockResolvedValue({ ...report, total_income: 10000, total_expense: 399.5,
    average_income: 833.33, average_expense: 33.29, transaction_count: 5, active_days: 1,
    monthly_data: [{ month: '10月', income: 10000, expense: 399.5, balance: 9600.5 }],
    max_expense_month: '10月', min_expense_month: '10月', best_savings_month: '10月',
  })
  const { view } = await page('/report')
  expect(view.get('.report-metrics').text()).toContain('全年摊月均支出')
  expect(view.get('.report-metrics').text()).toContain('¥33.29')
  expect(view.get('.report-metrics').text()).toContain('¥833.33')
  expect(view.text()).toContain('全年已记金额 ÷ 12')
  expect(view.text()).toContain('仅 1 个月有收支金额')
  expect(view.get('.report-highlights').text()).not.toContain('支出最多月份')
  expect(view.get('.report-highlights').text()).not.toContain('支出最少月份')
  expect(view.get('.report-highlights').text()).not.toContain('结余最高月份')
  expect(view.get('.report-highlights').text()).toContain('最大单笔支出')
})

it('compares positive-expense months only and preserves the server savings result including zero months', async () => {
  vi.mocked(reportApi.year).mockResolvedValue({ ...report,
    monthly_data: [{ month: '1月', income: 0, expense: 0, balance: 0 },
      { month: '10月', income: 0, expense: 25, balance: -25 },
      { month: '11月', income: 0, expense: 100, balance: -100 }],
    max_expense_month: '11月', min_expense_month: '10月', best_savings_month: '1月',
  })
  const { view } = await page('/report')
  const highlights = view.get('.report-highlights')
  expect(highlights.text()).toContain('11月支出最多月份')
  expect(highlights.text()).toContain('10月支出最少月份')
  expect(highlights.text()).toContain('1月结余最高月份')
  expect(view.text()).toContain('支出比较仅含有支出月份；结余比较包含零收支月份')
})

it('keeps empty reports free of fabricated month winners', async () => {
  vi.mocked(reportApi.year).mockResolvedValue({ ...report, transaction_count: 0, active_days: 0,
    monthly_data: [], max_expense_month: '1月', min_expense_month: '1月', best_savings_month: '1月', max_single_expense: 0,
  })
  const { view } = await page('/report')
  expect(view.get('.report-highlights').text()).not.toContain('1月')
  expect(view.text()).toContain('暂无可比较的月度收支')
})

it('labels rolling asset dates independently when a different report year is selected', async () => {
  vi.mocked(reportApi.year).mockImplementation(async year => ({ ...report, year }))
  const { view } = await page('/report')
  await view.get('select[aria-label="报告年份"]').setValue('2025')
  await flushPromises()
  expect(view.get('.report-summary').text()).toContain('2025')
  expect(view.get('.report-summary').text()).toContain('01-01 至 12-31')
  const trend = view.get('[aria-label="账户净值走势"]')
  expect(trend.text()).toContain('2026-10')
  expect(trend.text()).toContain('不随报告年份变化')
  expect(trend.text()).toContain('仅账户余额')
  expect(trend.text()).not.toContain('2025-')
  expect(statisticsApi.getAssetTrend).toHaveBeenCalledTimes(1)
})

it('shows the same-period expense comparison and per-category count without using expense_change', async () => {
  vi.mocked(statisticsApi.getOverview).mockResolvedValue({
    income: 0, expense: 999, balance: -999, income_change: 0, expense_change: -0.9, daily_average: 0, transaction_count: 0,
  })
  vi.mocked(statisticsApi.getTrend).mockImplementation(async month => ({
    items: month === '2026-10'
      ? [{ date: '2026-10-05', income: 0, expense: 200, balance: -200 }]
      : [{ date: '2026-11-05', income: 0, expense: 100, balance: -100 }],
    total_income: 0, total_expense: 0,
  }))
  vi.mocked(statisticsApi.getCategoryStats).mockResolvedValue({
    total: 100, items: [{ category_id: 'food', category_name: '餐饮', icon: 'utensils', color: '#007aff', amount: 100, count: 3, percentage: 100 }],
  })
  const { view } = await page('/statistics?month=2026-11')
  expect(view.get('.statistics-compare').text()).toContain('截至 30 日支出 ¥100.00')
  expect(view.get('.statistics-compare').text()).toContain('上月同期 ¥200.00')
  expect(view.get('.statistics-compare-delta').text()).toContain('50%')
  expect(view.get('.statistics-summary').text()).toContain('¥999.00')
  expect(view.get('.statistics-category-count').text()).toContain('3 笔')
})

it('hides the comparison when the previous month has no trend data', async () => {
  vi.mocked(statisticsApi.getTrend).mockImplementation(async month => ({
    items: month === '2026-11' ? [{ date: '2026-11-05', income: 0, expense: 100, balance: -100 }] : [],
    total_income: 0, total_expense: 0,
  }))
  const { view } = await page('/statistics?month=2026-11')
  expect(view.find('.statistics-compare').exists()).toBe(false)
})

it('shows a neutral zero change instead of a red up arrow', async () => {
  vi.mocked(statisticsApi.getTrend).mockImplementation(async month => ({
    items: [{ date: `${month}-05`, income: 0, expense: 100, balance: -100 }],
    total_income: 0, total_expense: 0,
  }))
  const { view } = await page('/statistics?month=2026-11')
  const delta = view.get('.statistics-compare-delta')
  expect(delta.text()).toContain('0%')
  expect(delta.attributes('aria-label')).toBe('较上月同期持平')
  expect(delta.classes()).not.toContain('is-up')
  expect(delta.classes()).toContain('is-flat')
})

it('hides the expense comparison when the income series is selected', async () => {
  vi.mocked(statisticsApi.getTrend).mockImplementation(async month => ({
    items: [{ date: `${month}-05`, income: 0, expense: month === '2026-10' ? 200 : 100, balance: -100 }],
    total_income: 0, total_expense: 0,
  }))
  const { view } = await page('/statistics?month=2026-11')
  expect(view.find('.statistics-compare').exists()).toBe(true)
  await view.get('[aria-label="趋势系列"]').findAll('button')[1]!.trigger('click')
  await flushPromises()
  expect(view.find('.statistics-compare').exists()).toBe(false)
})
