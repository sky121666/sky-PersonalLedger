import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Budget, BudgetListResponse } from './api'
import type { Category } from '@/modules/classification'
import type { FamilyMember } from '@/modules/family'
import { deferred, flushWork } from '@/test/componentScript'
import { useBudgetData } from './useBudgetData'
import { withBudgetQuery } from './__tests__/queryContext'
import { currentQueryIdentity, invalidateLedgerChange } from '@/platform/query'

const { getList, getCategories, getMembers } = vi.hoisted(() => ({
  getList: vi.fn(), getCategories: vi.fn(), getMembers: vi.fn()
}))
vi.mock('./api', () => ({ budgetApi: { getList } }))
vi.mock('@/modules/classification/categoryApi', () => ({ categoryApi: { getList: getCategories } }))
vi.mock('@/modules/family/api', () => ({ familyApi: { listMembers: getMembers } }))

const scopes: ReturnType<typeof effectScope>[] = []
const total: Budget = { id: 'total', category_id: null, amount: 6000, period: 'monthly', alert_threshold: 80, is_active: true, spent: 1200, percentage: 20 }
const categories: Category[] = [{ id: 'food', name: '餐饮', type: 'expense', icon: 'utensils', color: '#007aff', sort_order: 0, is_system: false }]
const members: FamilyMember[] = [{ id: 'parent', name: '家人', relationship: '', avatar: '', color: '#007aff', sort_order: 0, is_default: true, is_enabled: true }]
const response: BudgetListResponse = {
  total_budget: total,
  category_budgets: [{ ...total, id: 'food-budget', category_id: 'food', amount: 2000, percentage: 60 }],
  member_budgets: [{ ...total, id: 'member-budget', member_id: 'parent', amount: 3000, percentage: 40 }]
}

beforeEach(() => {
  vi.resetAllMocks()
  getList.mockResolvedValue(response)
  getCategories.mockResolvedValue(categories)
  getMembers.mockResolvedValue(members)
})
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

function data(month = ref('2026-10')) {
  const scope = effectScope()
  scopes.push(scope)
  const { state, client } = withBudgetQuery(scope, () => useBudgetData(month))
  return { ...state, client, dispose: () => scope.stop() }
}

describe('budget data lifecycle', () => {
  it('loads the three budget scopes and expense options without deriving new financial totals', async () => {
    const state = data()
    await state.loadData()
    expect(getCategories).toHaveBeenCalledExactlyOnceWith('expense', expect.objectContaining({ _sessionGeneration: 3, signal: expect.any(AbortSignal) }))
    expect(state.totalBudget.value).toEqual(total)
    expect(state.categoryBudgets.value).toEqual(response.category_budgets)
    expect(state.memberBudgets.value).toEqual(response.member_budgets)
    expect(state.categories.value).toEqual(categories)
    expect(state.familyMembers.value).toEqual(members)
    expect(state.loading.value).toBe(false)
    expect(state.loadFailed.value).toBe(false)
  })

  it('uses the selected month and ignores the previous month response after navigation', async () => {
    const pending = deferred<BudgetListResponse>()
    const month = ref('2026-09')
    getList.mockReturnValueOnce(pending.promise)
    const state = data(month)
    const first = state.loadData()
    expect(getList).toHaveBeenLastCalledWith('2026-09', expect.any(Object))
    month.value = '2026-10'
    await flushWork()
    expect(getList).toHaveBeenLastCalledWith('2026-10', expect.any(Object))
    expect(state.totalBudget.value?.spent).toBe(1200)
    pending.resolve({ ...response, total_budget: { ...total, spent: 10 } })
    await first
    expect(state.totalBudget.value?.spent).toBe(1200)
  })

  it('clears stale capability metadata while loading and cannot reuse it after a failure or legacy response', async () => {
    const metadata = {
      contract_version: 1, month: '2026-10', current_month: '2026-11', next_month: '2026-12',
      month_timezone: 'UTC', month_utc_offset_seconds: 0, month_timezone_basis: 'server_local' as const, unknown_scope_count: 0
    }
    getList.mockResolvedValueOnce({ ...response, metadata })
    const state = data()
    await state.loadData()
    expect(state.metadata.value).toEqual(metadata)
    const pending = deferred<BudgetListResponse>()
    getList.mockReturnValueOnce(pending.promise)
    const request = state.loadData()
    await flushWork()
    expect(state.metadata.value).toBeUndefined()
    pending.reject(Error('unavailable'))
    await request
    expect(state.metadata.value).toBeUndefined()
    await state.loadData()
    expect(state.metadata.value).toBeUndefined()
  })

  it('retains prior members on a partial failure while updating budgets and recovers on retry', async () => {
    const state = data()
    await state.loadData()
    getMembers.mockRejectedValueOnce(Error('member lookup unavailable'))
    getList.mockResolvedValueOnce({ ...response, total_budget: { ...total, amount: 7000 } })
    await state.loadData()
    expect(state.totalBudget.value?.amount).toBe(7000)
    expect(state.membersLoadFailed.value).toBe(true)
    expect(state.loadFailed.value).toBe(false)
    expect(state.familyMembers.value).toEqual(members)

    getMembers.mockResolvedValueOnce([])
    await state.loadData()
    expect(state.membersLoadFailed.value).toBe(false)
    expect(state.familyMembers.value).toEqual([])
  })

  it('keeps loading locked until the newly selected month settles and ignores the old success', async () => {
    const old = deferred<BudgetListResponse>(), current = deferred<BudgetListResponse>()
    getList.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const month = ref('2026-09')
    const state = data(month)
    const first = state.loadData()
    month.value = '2026-10'
    await flushWork()
    const second = state.loadData()
    old.resolve({ ...response, total_budget: { ...total, amount: 1 } })
    await first
    expect(state.totalBudget.value).toBeNull()
    expect(state.loading.value).toBe(true)
    current.resolve(response)
    await second
    expect(state.totalBudget.value?.amount).toBe(6000)
    expect(state.loading.value).toBe(false)
  })

  it('ignores an obsolete failure after the latest data has loaded', async () => {
    const old = deferred<BudgetListResponse>()
    getList.mockReturnValueOnce(old.promise)
    const month = ref('2026-09')
    const state = data(month)
    const first = state.loadData()
    month.value = '2026-10'
    await flushWork()
    await state.loadData()
    old.reject(Error('obsolete request'))
    await first
    expect(state.totalBudget.value?.amount).toBe(6000)
    expect(state.loadFailed.value).toBe(false)
    expect(state.loading.value).toBe(false)
  })

  it('marks a core read failure without presenting old data as newly loaded and can retry', async () => {
    const state = data()
    await state.loadData()
    getCategories.mockRejectedValueOnce(Error('categories unavailable'))
    await state.loadData()
    expect(state.loadFailed.value).toBe(true)
    expect(state.loading.value).toBe(false)
    expect(state.totalBudget.value).toEqual(total)
    await state.loadData()
    expect(state.loadFailed.value).toBe(false)
    expect(state.totalBudget.value).toEqual(total)
  })

  it('refreshes from Query invalidation and cancels an unfinished read on disposal', async () => {
    const state = data()
    await state.loadData()
    const pending = deferred<BudgetListResponse>()
    getList.mockReturnValueOnce(pending.promise)
    const refreshing = invalidateLedgerChange(state.client, currentQueryIdentity(), { kind: 'budget' })
    await flushWork()
    expect(getList).toHaveBeenCalledTimes(2)
    const signal = getList.mock.calls[1]![1].signal as AbortSignal
    state.dispose()
    expect(signal.aborted).toBe(true)
    pending.resolve(response)
    await refreshing
    await flushWork()
    expect(getList).toHaveBeenCalledTimes(2)
  })
})
