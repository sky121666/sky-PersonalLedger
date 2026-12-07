import { reactive } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, flushWork } from '@/test/transactionComponent'
import { componentScript as familyScript } from '@/test/componentScript'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'

const views: ReturnType<typeof componentScript>[] = []
function transactions(query = {}) {
  const queryState = queryHarness()
  const route=reactive({query})
  const navigate=vi.fn(({query})=>{route.query=query;return Promise.resolve()})
  const getList = vi.fn(async (_params?: unknown) => ({ list: [], total: 0 }))
  const mocks = {
    ...queryState.mocks,
    '@/modules/transactions/api': { transactionApi: { getList } },
    'vue-router': { useRoute: () => route, useRouter: () => ({push:navigate,replace:navigate}) },
    '@/modules/accounts': {accountApi:{getList:async()=>({list:[]})}},
    '@/modules/classification': {categoryApi:{getList:async()=>[]},tagApi:{list:async()=>[]}},
    '@/modules/family': {familyApi:{listMembers:async()=>[]}},
    '@/composables/useToast': { toast: { error: vi.fn(), success: vi.fn() } },
  }
  const view = componentScript('modules/transactions/TransactionsPage.vue', ['searchText', 'filters', 'filterOptions', 'openFilter', 'applyFilter', 'showFilter'], mocks)
  views.push({ ...view, unmount: () => { view.unmount(); queryState.dispose() } })
  getList.mockClear() // Ignore the initial URL read; test the edit/apply boundary.
  function openDialog() {
    view.entry.openFilter()
    const dialog = componentScript('modules/transactions/TransactionFiltersDialog.vue', ['filterDraft', 'filterError', 'fieldErrors', 'selectType', 'applyFilter'], mocks, {
      filters: view.entry.filters.value, keyword: view.entry.searchText.value,
      options: view.entry.filterOptions, returnFocus: null,
    }, { document: { activeElement: null, getElementById: () => null } })
    views.push(dialog)
    return dialog
  }
  return { ...view.entry, getList, navigate, openDialog }
}
afterEach(() => views.splice(0).forEach(view => view.unmount()))

describe('transaction filter drafts', () => {
  it('narrows selection strings and clears an empty type without widening the applied query', async () => {
    const e = transactions({ type: 'expense' })
    const dialog = e.openDialog()
    dialog.entry.selectType('income')
    expect(dialog.entry.filterDraft.value.type).toBe('income')
    dialog.entry.selectType('unsupported')
    expect(dialog.entry.filterDraft.value.type).toBe('income')
    dialog.entry.selectType('')
    expect(dialog.entry.filterDraft.value.type).toBeUndefined()
    expect(e.filters.value.type).toBe('expense')
    expect(e.getList).not.toHaveBeenCalled()
    await dialog.entry.applyFilter()
    expect(dialog.emitted).toEqual([['apply', { type: undefined, keyword: '' }]])
  })

  it('does not apply a changed type or dates before confirmation', async () => {
    const e = transactions()
    const dialog = e.openDialog()
    dialog.entry.filterDraft.value.type = 'transfer'
    dialog.entry.filterDraft.value.start_date = '2026-10-01'
    e.showFilter.value = false
    await flushWork()
    expect(e.filters.value.type).toBeUndefined()
    expect(e.getList).not.toHaveBeenCalled()
    const reopened = e.openDialog()
    expect(reopened.entry.filterDraft.value.start_date).toBeUndefined()
    expect(dialog.emitted).toEqual([])
  })
  it('rejects reversed dates without changing the active query', async () => {
    const e = transactions()
    const dialog = e.openDialog()
    dialog.entry.filterDraft.value = { type: 'expense', start_date: '2026-10-22', end_date: '2026-10-01' }
    await dialog.entry.applyFilter()
    await flushWork()
    expect(dialog.entry.fieldErrors.value.start_date).toContain('开始日期')
    expect(dialog.entry.fieldErrors.value.end_date).toContain('结束日期')
    expect(dialog.entry.filterError.value).toBe('')
    expect(dialog.emitted).toEqual([])
    expect(e.filters.value.start_date).toBeUndefined()
    expect(e.filters.value.end_date).toBeUndefined()
    expect(e.showFilter.value).toBe(true)
    expect(e.getList).not.toHaveBeenCalled()
    expect(e.navigate).not.toHaveBeenCalled()
  })
  it('hydrates a historical URL once without duplicating its list request', async () => {
    const e=transactions()
    e.navigate({query:{keyword:'已保存',account_id:'archived'}})
    await flushWork()
    expect(e.searchText.value).toBe('已保存')
    expect(e.getList).toHaveBeenCalledTimes(1)
    expect(e.getList.mock.calls[0]?.[0]).toEqual(expect.objectContaining({keyword:'已保存',account_id:'archived'}))
  })
  it('applies the confirmed filter once and preserves keyword search', async () => {
    const e = transactions({keyword:'药品'})
    const dialog = e.openDialog()
    dialog.entry.filterDraft.value = { type: 'transfer', start_date: '2026-10-01', end_date: '2026-10-21' }
    await dialog.entry.applyFilter()
    expect(dialog.emitted).toEqual([['apply', { type: 'transfer', start_date: '2026-10-01', end_date: '2026-10-21', keyword: '药品' }]])
    e.applyFilter(dialog.emitted[0]![1])
    await flushWork()
    expect(e.filters.value.type).toBe('transfer')
    expect(e.showFilter.value).toBe(false)
    expect(e.getList).toHaveBeenCalledTimes(1)
    expect(e.getList.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ keyword: '药品' }))
  })
})

describe('family attribution presentation', () => {
  it('keeps disabled member history and the real unassigned amount', async () => {
    const query = queryHarness()
    const view = familyScript('modules/family/pages/FamilyPage.vue', ['members', 'summary', 'statistics', 'attribution', 'displayMembers'], {
      ...query.mocks,
      './api': {
        familyApi: {
          listMembers: async () => [{ id: 'history', name: '历史成员', is_enabled: false }],
          getSummary: async () => ({ total_expense: 100, members: [{ member_id: 'history', expense_total: 60 }] }),
          getStatistics: async () => ({ total_expense: 100, members: [{ member_id: 'history', expense_total: 60, categories: [] }] }),
        },
        budgetApi: { getList: async () => ({ member_budgets: [] }) },
      },
      '@/composables/useToast': { toast: {} },
    })
    views.push({ ...view, unmount: () => { view.unmount(); query.dispose() } })
    const e = view.entry
    await flushWork()
    expect(e.attribution.value).toEqual({ assigned: 60, unassigned: 40 })
    expect(e.displayMembers.value.map((member: { member_id: string }) => member.member_id)).toContain('history')
  })
})

it('spaces sparse recorded days on the real calendar without changing their amounts', () => {
  const view = componentScript('modules/statistics/StatisticsTrendChart.vue', ['dailyTrend'], {}, {
    month: '2025-02', ready: true, loading: false,
    items: [{ date: '2025-02-10', income: 100, expense: 0, balance: 100 }],
  })
  views.push(view)
  const e = view.entry
  expect(e.dailyTrend.value).toHaveLength(28)
  expect(e.dailyTrend.value[0]).toEqual({ date: '2025-02-01', income: 0, expense: 0, balance: 0 })
  expect(e.dailyTrend.value[9].income).toBe(100)
  expect(e.dailyTrend.value.reduce((sum: number, row: { income: number }) => sum + row.income, 0)).toBe(100)
  view.props.ready = false
  expect(e.dailyTrend.value).toEqual([])
})
