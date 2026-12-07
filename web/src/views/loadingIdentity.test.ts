// @vitest-environment happy-dom
import { reactive } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, deferred, flushWork } from '@/test/componentScript'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'
import { currentQueryIdentity, invalidateLedgerChange } from '@/platform/query'
import { homePageHarness } from '@/app/workspace/homePageHarness.test-support'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn() }))
vi.mock('@/composables/useToast', () => ({ toast }))
const pages: ReturnType<typeof homePageHarness>[] = []
function setupHome(...options: Parameters<typeof homePageHarness>) {
  vi.clearAllMocks()
  const view = homePageHarness(...options)
  pages.push(view)
  return { ...view, toast }
}
afterEach(() => { pages.splice(0).forEach(page => page.unmount()) })

describe('mounted home query data and refresh results', () => {
  it('retains successful core balances when optional AI fails and reports partial refresh', async () => {
    const view = setupHome('ai')
    await view.entry.refresh()
    expect(view.entry.accountData.value).toEqual(view.data)
    expect(view.wrapper.text()).toContain('1,234.00')
    expect(view.toast.success).not.toHaveBeenCalledWith('刷新成功')
    expect(view.toast.warning).toHaveBeenCalled()
  })

  it('never formats unknown assets as zero or reports a failed core refresh as success', async () => {
    const view = setupHome('account')
    await view.entry.refresh()
    expect(view.entry.formatMoney(view.entry.accountData.value?.net_assets)).not.toBe('0.00')
    expect(view.wrapper.text()).toContain('账户资产加载失败')
    expect(view.toast.success).not.toHaveBeenCalled()
  })

  it('updates mounted cards through one domain invalidation and keeps the unrelated AI subscription quiet', async () => {
    const view = setupHome('ai')
    await view.entry.loadData()
    view.requests.splice(0)
    view.fixtures['/accounts'] = { ...view.data, net_assets: 88 }
    await invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'account' })
    await flushWork()
    expect(view.wrapper.text()).toContain('88.00')
    expect(view.requests.filter(request => request.url === '/accounts')).toHaveLength(1)
    expect(view.requests.filter(request => request.url === '/ai/reports')).toHaveLength(0)
  })

  it('hides old-month amounts when a different statistics month fails to load', async () => {
    let fail = false
    const query = queryHarness()
    const route = reactive({ query: { month: '2026-10' } })
    const view = componentScript('modules/statistics/pages/StatisticsPage.vue', ['loadData', 'selectedMonth', 'overview', 'categoryStats', 'trendData'], {
      'vue-router': { useRoute: () => route, useRouter: () => ({ replace: ({ query }: any) => { route.query = query; return Promise.resolve() } }) },
      ...query.mocks,
      './useStatisticsReadingPosition': { useStatisticsReadingPosition: () => {} },
      '@/composables/useToast': { toast: { error: vi.fn() } },
      './api': { statisticsApi: { getOverview: async () => ({ expense: 120 }), getCategoryStats: async () => ({ total: 120, items: [{ amount: 120 }] }), getTrend: async () => { if (fail) throw Error('trend unavailable'); return { items: [{ expense: 120 }] } } } },
    })
    try {
      await view.entry.loadData()
      fail = true
      view.entry.selectedMonth.value = '2025-01'
      await view.entry.loadData()
      expect(view.entry.overview.value).toBeNull()
      expect(view.entry.categoryStats.value).toEqual([])
      expect(view.entry.trendData.value).toEqual([])
    } finally { view.unmount(); query.dispose() }
  })
})

describe('mounted home calendar query identity', () => {
  it('does not show the prior date transactions after selecting a failed date', async () => {
    const view = setupHome()
    view.entry.handleDateSelect('2025-02-01')
    await vi.waitFor(() => expect(view.entry.dateTransactions.value).toHaveLength(1))
    view.entry.handleDateSelect('2025-02-02')
    await vi.waitFor(() => expect(view.entry.dateTransactionsFailed.value).toBe(true))
    expect(view.entry.dateTransactions.value).toEqual([])
  })
})

describe('calendar refresh completion identity', () => {
  const dayA = '2025-03-01'
  const dayB = '2025-03-02'
  const transactions = (date: string) => ({ list: [{ id: date, transaction_date: date }], total: 1 })

  it.each(['success', 'failure'] as const)('does not toast an obsolete A refresh after B succeeds when A ends with %s', async outcome => {
    const pending = deferred()
    const view = setupHome(null, async params => !params.start_date
      ? { list: [] }
      : params.start_date === dayA ? pending.promise : transactions(dayB))
    view.entry.viewMode.value = 'calendar'
    view.entry.selectedDate.value = dayA
    const refreshingA = view.entry.refresh()
    await vi.waitFor(() => expect(view.requests.some(request => request.params?.start_date === dayA)).toBe(true))
    view.entry.handleDateSelect(dayB)
    await vi.waitFor(() => expect(view.entry.dateTransactions.value[0]?.id).toBe(dayB))
    if (outcome === 'success') pending.resolve(transactions(dayA))
    else pending.reject(Error('obsolete A failure'))
    await refreshingA
    expect(view.toast.error).not.toHaveBeenCalled()
    expect(view.toast.success).not.toHaveBeenCalled()
    expect(view.entry.dateTransactionsFailed.value).toBe(false)
    expect(view.entry.dateTransactions.value[0].id).toBe(dayB)
  })

  it('reports a superseded date request as stale rather than failed', async () => {
    const pending = deferred()
    const view = setupHome(null, async params => params.start_date === dayA ? pending.promise : transactions(dayB))
    view.entry.selectedDate.value = dayA
    const loadingA = view.entry.loadDateTransactions(dayA)
    await flushWork()
    view.entry.selectedDate.value = dayB
    expect(await view.entry.loadDateTransactions(dayB)).toBe('success')
    pending.resolve(transactions(dayA))
    expect(await loadingA).toBe('stale')
  })

  it('does not retarget an A refresh to B if the date changes while core reads wait', async () => {
    const account = deferred()
    const view = setupHome(null, async params => params.start_date ? transactions(params.start_date) : { list: [] }, () => account.promise)
    view.entry.viewMode.value = 'calendar'
    view.entry.selectedDate.value = dayA
    const refreshing = view.entry.refresh()
    view.entry.handleDateSelect(dayB)
    await vi.waitFor(() => expect(view.entry.dateTransactions.value[0]?.id).toBe(dayB))
    account.resolve(view.data)
    await refreshing
    expect(view.requests.filter(request => request.params?.start_date === dayB)).toHaveLength(1)
    expect(view.toast.success).not.toHaveBeenCalled()
  })

  it('still reports the current date failure when optional core-side data also fails', async () => {
    const view = setupHome('ai')
    view.entry.viewMode.value = 'calendar'
    view.entry.selectedDate.value = '2025-02-02'
    await view.entry.refresh()
    expect(view.toast.error).toHaveBeenCalledWith('所选日期交易刷新失败，请重试')
    expect(view.toast.success).not.toHaveBeenCalled()
  })
})
