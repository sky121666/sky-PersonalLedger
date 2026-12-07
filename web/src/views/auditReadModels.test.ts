import { createPinia, setActivePinia } from 'pinia'
import { useWorkspacePreferencesStore } from '@/app/workspace/workspacePreferences'
import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/platform/session/api', () => ({ authApi: { getProfile: async () => ({ id: 1 }) } }))
import { componentScript, deferred, flushWork } from '@/test/componentScript'
import { componentScript as transactionScript } from '@/test/transactionComponent'
import { invalidateLedgerChange, type QueryIdentity, type LedgerChange } from '@/platform/query'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'
import { homeQueryHarness } from '@/app/workspace/homeQueryHarness.test-support'
import { useHomeDateTransactions } from '@/app/workspace/useHomeDateTransactions'
import type { InternalAxiosRequestConfig } from 'axios'
import { statisticsApi, statisticsQueries } from '@/modules/statistics'

const views: ReturnType<typeof componentScript>[] = []
afterEach(() => {
  views.splice(0).forEach(v => v.unmount())
  vi.restoreAllMocks()
})
const toast = { error: vi.fn(), success: vi.fn(), warning: vi.fn() }
function view(file: string, exposed: string[], mocks: Record<string, unknown>, props = {}) {
  const query = ['modules/classification/pages/CategoryPage.vue', 'modules/statistics/pages/ReportPage.vue'].includes(file) ? queryHarness() : null
  const calendar = file === 'modules/transactions/TransactionCalendar.vue'
  if (calendar) {
    const fixture = mocks['@/modules/statistics'] as { statisticsApi: Pick<typeof statisticsApi, 'getTrend'> }
    vi.spyOn(statisticsApi, 'getTrend').mockImplementation(fixture.statisticsApi.getTrend)
    mocks = { ...mocks, '@/modules/statistics': { statisticsQueries } }
  }
  const v = (calendar ? transactionScript : componentScript)(file, exposed, { '@/app/workspace/workspacePreferences': { useWorkspacePreferencesStore: () => { setActivePinia(createPinia()); return useWorkspacePreferencesStore() } }, '@/composables/useToast': { toast }, ...mocks,
    ...query?.mocks,
  }, props)
  views.push({ ...v, unmount: () => { v.unmount(); query?.dispose() } })
  return { ...v.entry, invalidate: calendar
    ? (change: LedgerChange) => invalidateLedgerChange(v.queryClient, v.queryClient.getQueryCache().findAll()[0]!.queryKey[1] as QueryIdentity, change)
    : query?.notifyLedgerMutation }
}

describe('audited report and category query isolation', () => {
  it('clears a successful year when the selected different year fails', async () => {
    const e = view('modules/statistics/pages/ReportPage.vue', ['selectedYear', 'report', 'loadReport'], {
      './api': {
        reportApi: {
          year: async (year: number) => { if (year === 2025) throw Error('offline'); return { year, total_expense: 123 } },
          years: async () => [2026],
        },
        statisticsApi: { getAssetTrend: async () => ({ items: [], current_net_worth: 20 }) },
      },
    })
    e.selectedYear.value = 2026
    await e.loadReport()
    e.selectedYear.value = 2025
    await e.loadReport()
    expect(e.report.value).toBeNull()
  })

  it('refreshes available years when a newly backdated transaction is recorded', async () => {
    let availableYears = [2026]
    const e = view('modules/statistics/pages/ReportPage.vue', ['availableYears', 'loadYears'], {
      './api': {
        reportApi: { years: async () => availableYears, year: async () => ({ year: 2026 }) },
        statisticsApi: { getAssetTrend: async () => ({ items: [], current_net_worth: 0 }) },
      },
    })
    await e.loadYears()
    availableYears = [2026, 2020]
    e.invalidate?.({ kind: 'transaction', months: ['2020-11'] })
    await flushWork()
    expect(e.availableYears.value).toEqual([2026, 2020])
  })

  it('exports the selected report year through the public data-tools entry', async () => {
    const downloadCSV = vi.fn().mockResolvedValue(undefined)
    const e = view('modules/statistics/pages/ReportPage.vue', ['selectedYear', 'exporting', 'handleExportCSV'], {
      '@/modules/data-tools': { dataExportApi: { downloadCSV } },
      './api': {
        reportApi: { years: async () => [2026], year: async () => ({ year: 2026 }) },
        statisticsApi: { getAssetTrend: async () => ({ items: [], current_net_worth: 0 }) },
      },
    })
    e.selectedYear.value = 2025
    await e.handleExportCSV()
    expect(downloadCSV).toHaveBeenCalledExactlyOnceWith({ start_date: '2025-01-01', end_date: '2025-12-31' })
    expect(e.exporting.value).toBe(false)
  })

  it('ignores the late expense response after the income tab loaded', async () => {
    const expense = deferred()
    const e = view('modules/classification/pages/CategoryPage.vue', ['activeTab', 'categories', 'loadCategories'], {
      './categoryApi': { categoryApi: { getList: (type: string) => type === 'expense' ? expense.promise : Promise.resolve([{ id: 'income', type }]) } },
    })
    const old = e.loadCategories()
    e.activeTab.value = 'income'
    await flushWork()
    expense.resolve([{ id: 'expense', type: 'expense' }])
    await old
    expect(e.categories.value.map((c: any) => c.id)).toEqual(['income'])
  })
})

describe('calendar query and mutation freshness', () => {
  it('does not overwrite the new month with an old month response', async () => {
    const january = deferred()
    const e = view('modules/transactions/TransactionCalendar.vue', ['nextMonth', 'trendData'], {
      '@/modules/statistics': { statisticsApi: { getTrend: (month: string) => month === '2025-01' ? january.promise : Promise.resolve({ items: [{ date: '2025-02-01', expense: 20 }] }) } },
    }, { initialDate: '2025-01' })
    e.nextMonth()
    await flushWork()
    january.resolve({ items: [{ date: '2025-01-01', expense: 10 }] })
    await flushWork()
    expect(e.trendData.value[0].date).toBe('2025-02-01')
  })

  it('refreshes calendar amounts after a ledger mutation without switching month', async () => {
    let expense = 10
    const e = view('modules/transactions/TransactionCalendar.vue', ['trendData'], {
      '@/modules/statistics': { statisticsApi: { getTrend: async () => ({ items: [{ date: '2025-01-01', expense }] }) } },
    }, { initialDate: '2025-01' })
    await flushWork()
    expense = 25
    await e.invalidate?.({ kind: 'transaction', months: ['2025-01'] })
    await flushWork()
    expect(e.trendData.value[0].expense).toBe(25)
  })

  it('appends the 101st daily transaction when requesting page two', async () => {
    const host = homeQueryHarness()
    host.fixtures['/transactions'] = (config: InternalAxiosRequestConfig) => ({
      total: 101, list: Array.from({ length: config.params.page === 1 ? 100 : 1 }, (_, index) => ({ id: `${config.params.page}-${index}`, transaction_date: '2025-01-01' })),
    })
    try {
      const model = host.run(() => useHomeDateTransactions(ref('2025-01-01'), true))
      await model.load()
      await model.load('2025-01-01', 2)
      expect(model.transactions.value).toHaveLength(101)
      expect(model.transactions.value[100]?.id).toBe('2-0')
    } finally { host.dispose() }
  })
})
