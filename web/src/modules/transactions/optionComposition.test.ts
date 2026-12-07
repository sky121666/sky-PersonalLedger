import { computed, createApp, effectScope, reactive } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLedgerQueryClient } from '@/platform/query/client'
import { bindSessionPort } from '@/platform/session/port'
import { accountApi, useAccounts } from '@/modules/accounts'
import { categoryApi, tagApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import { deferred, flushWork } from '@/test/componentScript'
import { useTransactionFilterOptions } from './useTransactionFilterOptions'
import { useTransactionOptions } from './useTransactionOptions'

vi.mock('@/modules/accounts/api', () => ({ accountApi: { getList: vi.fn() } }))
vi.mock('@/modules/classification/categoryApi', () => ({ categoryApi: { getList: vi.fn() } }))
vi.mock('@/modules/classification/tagApi', () => ({ tagApi: { list: vi.fn() } }))
vi.mock('@/modules/family/api', () => ({ familyApi: { listMembers: vi.fn() } }))

const cleanups: (() => void)[] = []
const account = (name = '现金', archived = false) => ({ id: archived ? 'old' : 'cash', name, type: 'cash' as const, initial_balance: 100, current_balance: 100, is_archived: archived, icon: '💵', color: '#123456', sort_order: 0, total_paid: 0 })
const response = (name = '现金', archived = false) => ({ list: [account(name), ...(archived ? [account('历史账户', true)] : [])], total_assets: 100, total_liabilities: 0, net_assets: 100 })

beforeEach(() => {
  vi.mocked(accountApi.getList).mockImplementation(async archived => response('现金', archived))
  vi.mocked(categoryApi.getList).mockResolvedValue([{ id: 'food', name: '餐饮', type: 'expense', icon: '🍽️', color: '#ff0000', is_system: false, sort_order: 0 }])
  vi.mocked(tagApi.list).mockResolvedValue([])
  vi.mocked(familyApi.listMembers).mockResolvedValue([])
})
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.resetAllMocks() })

function harness() {
  const session = reactive({ userId: 7 as number | null, sessionGeneration: 1, accessToken: 'fixture', refresh: async () => false, clearSession() {}, onExpired() {} })
  bindSessionPort(session)
  const client = createLedgerQueryClient()
  const app = createApp({})
  app.use(VueQueryPlugin, { queryClient: client })
  cleanups.push(() => { client.clear(); client.unmount() })
  function consume<T>(setup: () => T) {
    const scope = effectScope()
    const value = app.runWithContext(() => scope.run(setup))!
    cleanups.unshift(() => scope.stop())
    return { value, stop: () => scope.stop() }
  }
  return { client, session, consume }
}

describe('shared transaction option sources', () => {
  it('keeps successful required and member sources when optional tags fail', async () => {
    const member = { id: 'member', name: '家人', is_enabled: true }
    const failure = Error('tags unavailable')
    vi.mocked(familyApi.listMembers).mockResolvedValue([member] as any)
    vi.mocked(tagApi.list).mockRejectedValue(failure)
    const h = harness()
    const options = h.consume(() => useTransactionOptions()).value
    await options.load()
    expect(options.data.value.accounts).toEqual(response().list)
    expect(options.data.value.categories[0]?.id).toBe('food')
    expect(options.data.value.familyMembers).toEqual([member])
    expect(options.data.value.tags).toEqual([])
    expect(options.failures.value).toEqual({ tags: failure })
  })

  it('isolates synchronous and asynchronous source failures from valid empty data', async () => {
    const categoryFailure = Error('categories unavailable'), memberFailure = Error('members unavailable')
    vi.mocked(categoryApi.getList).mockImplementation(() => { throw categoryFailure })
    vi.mocked(familyApi.listMembers).mockRejectedValue(memberFailure)
    vi.mocked(tagApi.list).mockResolvedValue([])
    const h = harness()
    const options = h.consume(() => useTransactionOptions()).value
    await options.load()
    expect(options.data.value.accounts).toEqual(response().list)
    expect(options.data.value.categories).toEqual([])
    expect(options.data.value.familyMembers).toEqual([])
    expect(options.data.value.tags).toEqual([])
    expect(options.failures.value).toEqual({ categories: categoryFailure, familyMembers: memberFailure })
  })

  it('reuses the account owner query instead of fetching a second composite cache', async () => {
    const h = harness()
    h.consume(() => useAccounts(true))
    const filters = h.consume(() => useTransactionFilterOptions(computed(() => ({})))).value
    await vi.waitFor(() => expect(filters.state.choices.account_id).toHaveLength(2))
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
    expect(h.client.getQueryCache().findAll().some(query => query.queryKey[2] === 'transactions' && query.queryKey[3] === 'options')).toBe(false)
  })

  it('projects owner-cache updates immediately without resetting the selected historical filter', async () => {
    const h = harness()
    const filters = h.consume(() => useTransactionFilterOptions(computed(() => ({ account_id: 'old' })))).value
    await vi.waitFor(() => expect(filters.state.choices.account_id).toHaveLength(2))
    vi.mocked(accountApi.getList).mockResolvedValue(response('改名后的现金', true))
    await h.client.invalidateQueries({ predicate: query => query.queryKey[2] === 'accounts' })
    await vi.waitFor(() => expect(filters.state.choices.account_id[0]?.label).toBe('改名后的现金'))
    expect(filters.description.value).toContain('历史账户')
  })

  it('separates archive scopes and retains successful sources during a failed-source retry', async () => {
    const h = harness()
    const active = h.consume(() => useAccounts(false)).value
    vi.mocked(tagApi.list).mockRejectedValueOnce(Error('标签暂不可用'))
    const filters = h.consume(() => useTransactionFilterOptions(computed(() => ({})))).value
    await vi.waitFor(() => expect(filters.state.error).toContain('部分'))
    expect(active.data.value?.list).toHaveLength(1)
    expect(filters.state.choices.account_id).toHaveLength(2)
    expect(filters.state.choices.category_id[0]?.label).toBe('餐饮')
    const calls = vi.mocked(accountApi.getList).mock.calls.length
    await filters.load()
    expect(filters.state.error).toBe('')
    expect(accountApi.getList).toHaveBeenCalledTimes(calls)
    expect(tagApi.list).toHaveBeenCalledTimes(2)
  })

  it('does not cancel a shared in-flight account read when the option consumer closes', async () => {
    const pending = deferred<ReturnType<typeof response>>()
    vi.mocked(accountApi.getList).mockReturnValue(pending.promise)
    const h = harness()
    const accounts = h.consume(() => useAccounts(true)).value
    const filters = h.consume(() => useTransactionFilterOptions(computed(() => ({}))))
    await flushWork()
    const signal = vi.mocked(accountApi.getList).mock.calls[0]![1]!.signal!
    filters.stop()
    expect(signal.aborted).toBe(false)
    pending.resolve(response('共享读取', true))
    await vi.waitFor(() => expect(accounts.data.value?.list[0]?.name).toBe('共享读取'))
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
  })

  it('hides old options synchronously when the owner changes', async () => {
    const h = harness()
    const filters = h.consume(() => useTransactionFilterOptions(computed(() => ({})))).value
    await vi.waitFor(() => expect(filters.state.choices.account_id).toHaveLength(2))
    h.session.userId = null
    h.session.sessionGeneration++
    expect(filters.state.choices.account_id).toEqual([])
    expect(filters.state.error).toContain('用户')
  })
})
