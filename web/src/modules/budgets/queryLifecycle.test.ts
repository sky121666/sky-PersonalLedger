import { createApp, effectScope, reactive, ref } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { budgetApi, type BudgetListResponse } from './api'
import { categoryApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient } from '@/platform/query'
import { deferred, flushWork } from '@/test/componentScript'
import { useBudgetData } from './useBudgetData'

const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const disposals: (() => void)[] = []
const result: BudgetListResponse = {
  total_budget: {
    id: 'total', category_id: null, amount: null, scope_basis: 'unknown',
    alert_threshold: 80, is_active: false, spent: 120,
  },
  category_budgets: [], member_budgets: [],
}

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({
    accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(budgetApi, 'getList').mockResolvedValue(result)
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
})

afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

function host() {
  const client = createLedgerQueryClient()
  const app = createApp({})
  app.use(VueQueryPlugin, { queryClient: client })
  const scopes: ReturnType<typeof effectScope>[] = []
  disposals.push(() => {
    scopes.forEach(scope => scope.stop())
    client.clear()
    client.unmount()
  })
  function read(month = ref('2026-11')) {
    const scope = effectScope()
    scopes.push(scope)
    const state = app.runWithContext(() => scope.run(() => useBudgetData(month)))!
    return { state, month, dispose: () => scope.stop() }
  }
  return { client, read }
}

it('shares one month read across consumers while keeping an unknown allowance null', async () => {
  const workspace = host()
  const first = workspace.read()
  await flushWork()
  expect(first.state.totalBudget.value?.spent).toBe(120)
  const second = workspace.read()
  await flushWork()
  expect(budgetApi.getList).toHaveBeenCalledTimes(1)
  expect(second.state.totalBudget.value?.amount).toBeNull()
  expect(second.state.totalBudget.value?.spent).toBe(120)
  expect(second.state.metadata.value).toBeUndefined()
})

it('cancels the old month and never labels its late response as the selected month', async () => {
  const pending = deferred<BudgetListResponse>()
  vi.mocked(budgetApi.getList).mockReturnValueOnce(pending.promise)
  const view = host().read()
  const old = view.state.loadData()
  await flushWork()
  const options = vi.mocked(budgetApi.getList).mock.calls[0]?.[1]
  view.month.value = '2026-12'
  await flushWork()
  expect(options?.signal?.aborted).toBe(true)
  pending.resolve({ ...result, total_budget: { ...result.total_budget!, spent: 999 } })
  await old
  await flushWork()
  expect(view.state.totalBudget.value?.spent).toBe(120)
})

it('does not expose a previous owner snapshot after the session changes', async () => {
  const view = host().read()
  await view.state.loadData()
  const pending = deferred<BudgetListResponse>()
  vi.mocked(budgetApi.getList).mockReturnValueOnce(pending.promise)
  session.userId = 8
  session.sessionGeneration = 4
  await flushWork()
  expect(view.state.totalBudget.value).toBeNull()
  pending.resolve({ ...result, total_budget: { ...result.total_budget!, spent: 20 } })
  await flushWork()
  expect(view.state.totalBudget.value?.spent).toBe(20)
})
