import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, reactive, ref } from 'vue'
import type { InternalAxiosRequestConfig } from 'axios'
import { useQuery } from '@tanstack/vue-query'
import { accountQueries } from '@/modules/accounts'
import { aiQueries } from '@/modules/ai'
import { invalidateLedgerChange, currentQueryIdentity } from '@/platform/query'
import { deferred, flushWork } from '@/test/componentScript'
import { homeQueryHarness } from './homeQueryHarness.test-support'

let host: ReturnType<typeof homeQueryHarness>
beforeEach(() => { host = homeQueryHarness() })
afterEach(() => host.dispose())

describe('home public query subscriptions', () => {
  it('subscribes to inventory only while the card is enabled', async () => {
    const optional = reactive({ inventory: false, lending: false, family: false, ai: false, budgetDetails: false, accountIds: [] })
    host.fixtures['/inventory'] = () => Promise.resolve({ items: [], categories: [] })
    const model = host.overview({ optional: () => optional })
    await model.load()
    const requests = () => host.requests.filter(request => request.url === '/inventory')
    expect(requests()).toHaveLength(0)
    optional.inventory = true
    await vi.waitFor(() => expect(model.inventory.value.phase).toBe('ready'))
    expect(requests()).toHaveLength(1)
    optional.inventory = false
    await model.load()
    expect(model.inventory.value.phase).toBe('idle')
    expect(requests()).toHaveLength(1)
  })

  it('keeps account selection and retry independent of a pending optional source', async () => {
    const pendingAI = deferred()
    host.fixtures['/ai/reports'] = () => pendingAI.promise
    const model = host.overview()
    await vi.waitFor(() => expect(model.accounts.value.phase).toBe('ready'))
    expect(model.loading.value).toBe(true)
    expect(model.accountsLoading?.value).toBe(false)
    host.requests.splice(0)
    await model.reloadAccounts()
    expect(host.requests.map(request => request.url)).toEqual(['/accounts'])
    expect(model.accountsLoading.value).toBe(false)
    pendingAI.resolve([])
    await flushWork()
  })

  it('shares the module account query and derives separate resource states from its cache', async () => {
    const model = host.overview()
    await vi.waitFor(() => expect(model.accounts.value.phase).toBe('ready'))
    const other = host.run(() => useQuery(computed(() => accountQueries.list(currentQueryIdentity()))))
    await flushWork()
    expect(host.requests.filter(request => request.url === '/accounts')).toHaveLength(1)
    expect(model.accounts.value).toMatchObject({ phase: 'ready', data: { net_assets: 1 } })
    expect(model.accounts.value.receivedAt).toBeGreaterThan(0)
    expect(other.data.value?.net_assets).toBe(1)
    const key = host.client.getQueryCache().findAll().find(query => query.queryKey[2] === 'accounts')!
    expect(key.getObserversCount()).toBe(2)
    host.client.setQueryData(key.queryKey, { ...other.data.value!, net_assets: 123 })
    await nextTick()
    expect(model.accounts.value.data?.net_assets).toBe(123)
    expect(model.failures.value).toEqual([])
  })

  it('keeps successful values and marks only the failed optional source', async () => {
    host.fixtures['/ai/reports'] = () => { throw Error('AI down') }
    const model = host.overview()
    expect(await model.load()).toBe('partial')
    expect(model.accounts.value.phase).toBe('ready')
    expect(model.overview.value.phase).toBe('ready')
    expect(model.ai.value.phase).toBe('error')
    expect(model.failures.value).toEqual(['AI 分析'])
    expect(host.requests.filter(request => request.url === '/ai/reports')).toHaveLength(1)
  })

  it('responds to domain invalidation once without globally refreshing AI', async () => {
    const model = host.overview()
    await model.load()
    host.requests.splice(0)
    host.fixtures['/accounts'] = { list: [], total_assets: 88, total_liabilities: 0, net_assets: 88 }
    await invalidateLedgerChange(host.client, currentQueryIdentity(), { kind: 'transaction', months: [model.month.value] })
    await flushWork()
    expect(model.accounts.value.data?.net_assets).toBe(88)
    expect(host.requests.map(request => request.url).sort()).toEqual([
      '/accounts', '/budgets/summary', '/debt/summary', '/family/summary',
      '/lendings/summary', '/statistics/overview', '/transactions',
    ])
    expect(host.client.getQueryState(aiQueries.reports(currentQueryIdentity()).queryKey)?.isInvalidated).toBe(false)
  })

  it('keeps the financial scope when optional cards are hidden', async () => {
    const optional = reactive({ inventory: false, lending: false, family: false, ai: false, budgetDetails: false, accountIds: [] as string[] })
    const model = host.overview({ optional: () => optional })
    await model.load()
    expect(model.accounts.value.data).toMatchObject({ net_assets: 1, total_assets: 1 })
    expect(host.requests.map(request => request.url).sort()).toEqual([
      '/accounts', '/budgets/summary', '/debt/summary', '/statistics/overview', '/transactions',
    ])
    optional.ai = true
    await vi.waitFor(() => expect(model.ai.value.phase).toBe('ready'))
    optional.ai = false
    await nextTick()
    expect(model.ai.value.phase).toBe('idle')
    expect(model.accounts.value.data?.net_assets).toBe(1)
    expect(host.requests.filter(request => request.url === '/accounts')).toHaveLength(1)
  })

  it('uses the selected month in the shared statistics, family and budget detail keys', async () => {
    const month = ref('2026-10')
    const model = host.overview({
      currentMonth: month,
      optional: () => ({ inventory: false, lending: false, family: true, ai: false, budgetDetails: true, accountIds: [] }),
    })
    await model.load()
    month.value = '2026-11'
    await model.load()
    for (const path of ['/statistics/overview', '/family/summary', '/budgets']) {
      expect(host.requests.filter(request => request.url === path).map(request => request.params?.month)).toEqual(['2026-10', '2026-11'])
    }
    expect(model.month.value).toBe('2026-11')
  })
})

describe('home optional source ownership', () => {
  it('keeps a pending family refresh when another optional widget is enabled', async () => {
    const optional = reactive({ inventory: false, lending: false, family: true, ai: false, budgetDetails: false, accountIds: [] as string[] })
    const model = host.overview({ optional: () => optional })
    await model.load()
    const family = deferred()
    host.fixtures['/family/summary'] = () => family.promise
    const refreshing = model.load()
    await vi.waitFor(() => expect(host.requests.filter(request => request.url === '/family/summary')).toHaveLength(2))
    optional.ai = true
    const adding = model.loadOptional()
    family.resolve({ month: '2026-11', total_expense: 45, members: [] })
    await adding
    expect(await refreshing).toBe('success')
    expect(model.family.value.data?.total_expense).toBe(45)
    expect(host.requests.filter(request => request.url === '/family/summary')).toHaveLength(2)
  })

  it('loads optional budget details and deduplicates account queries', async () => {
    const optional = reactive({ inventory: false, lending: false, family: false, ai: false, budgetDetails: false, accountIds: [] as string[] })
    const model = host.overview({ optional: () => optional })
    await model.load()
    optional.budgetDetails = true
    optional.accountIds = ['card', 'card', 'cash']
    await model.loadOptional()
    await model.loadOptional()
    expect(host.requests.filter(request => request.url === '/budgets')).toHaveLength(1)
    expect(host.requests.filter(request => request.url === '/transactions' && request.params?.account_id).map(request => request.params)).toEqual([
      { account_id: 'card', page_size: 3 }, { account_id: 'cash', page_size: 3 },
    ])
    expect(Object.keys(model.accountTransactions.value)).toEqual(['card', 'cash'])
  })

  it('does not dispatch before profile confirmation and binds every HTTP read to its session and signal', async () => {
    host.session.userId = null
    const model = host.overview()
    await flushWork()
    expect(host.requests).toEqual([])
    expect(model.accounts.value).toMatchObject({ phase: 'loading', data: null })
    expect(await model.load()).toBe('failed')
    host.session.userId = 7
    await vi.waitFor(() => expect(model.accounts.value.phase).toBe('ready'))
    for (const request of host.requests) {
      expect((request as InternalAxiosRequestConfig & { _sessionGeneration?: number })._sessionGeneration).toBe(1)
      expect(request.signal).toBeDefined()
    }
  })

  it('rejects late core and optional responses after the session changes', async () => {
    const late = deferred()
    host.fixtures['/accounts'] = () => late.promise
    host.fixtures['/ai/reports'] = () => late.promise
    const model = host.overview()
    const loading = model.load()
    await vi.waitFor(() => expect(host.requests.filter(request => ['/accounts', '/ai/reports'].includes(request.url!))).toHaveLength(2))
    const old = host.requests.find(request => request.url === '/accounts')!
    host.session.userId = 8
    host.session.sessionGeneration = 2
    host.fixtures['/accounts'] = { list: [], total_assets: 22, total_liabilities: 0, net_assets: 22 }
    host.fixtures['/ai/reports'] = []
    await vi.waitFor(() => expect(model.accounts.value.data?.net_assets).toBe(22))
    expect(old.signal?.aborted).toBe(true)
    late.resolve({ list: [], net_assets: 999 })
    expect(await loading).toBe('stale')
    expect(model.accounts.value.data?.net_assets).toBe(22)
    expect(model.ai.value.data).toEqual([])
  })
})
