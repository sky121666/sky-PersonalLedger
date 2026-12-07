import { computed, createApp, effectScope, reactive, ref } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLedgerQueryClient } from '@/platform/query/client'
import { bindSessionPort } from '@/platform/session/port'
import { transactionApi } from './api'
import { flushWork, deferred } from '@/test/componentScript'
import type { TransactionListFilters } from './transactionListParams'
import { useTransactionList } from './useTransactionList'
import { transactionQueries } from './queries'

vi.mock('./api', () => ({ transactionApi: { getList: vi.fn() } }))

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  vi.mocked(transactionApi.getList).mockReset()
})

function list(initial: TransactionListFilters = {}, userId: number | null = 7) {
  const session = reactive({
    userId, sessionGeneration: 1, accessToken: 'fixture',
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  bindSessionPort(session)
  const client = createLedgerQueryClient()
  const scope = effectScope()
  const app = createApp({})
  app.use(VueQueryPlugin, { queryClient: client })
  const filters = ref(initial)
  const invalid = ref('')
  const entry = app.runWithContext(() => scope.run(() =>
    useTransactionList(computed(() => filters.value), computed(() => ({ error: invalid.value })), () => {}),
  ))!
  cleanups.push(() => { scope.stop(); client.clear(); client.unmount() })
  return { entry, filters, session, client, invalid }
}

function page(id: string, total = 1) {
  return { list: [{ id }] as any, total, page: 1, page_size: 20 }
}

describe('transaction queries use the active owner and cancellation', () => {
  it('exposes ordinary paged list options with exact filters and owner-bound cancellation', async () => {
    vi.mocked(transactionApi.getList).mockResolvedValue(page('recent'))
    const view = list({}, null)
    const options = transactionQueries.list({
      origin: 'http://fixture.test', apiBase: '/api/v1', userId: 7, sessionGeneration: 4,
    }, { page: 3, page_size: 10, account_id: 'cash', start_date: '2026-11-04', end_date: '2026-11-04', type: 'expense' })
    const result = await view.client.fetchQuery(options)
    expect(result.list[0]?.id).toBe('recent')
    expect(transactionApi.getList).toHaveBeenCalledExactlyOnceWith({
      page: 3, page_size: 10, account_id: 'cash', start_date: '2026-11-04', end_date: '2026-11-04', type: 'expense',
    }, expect.objectContaining({ _sessionGeneration: 4, signal: expect.any(AbortSignal) }))
  })

  it('blocks an unknown owner even when ordinary list options are fetched imperatively', async () => {
    const view = list({}, null)
    const options = transactionQueries.list({
      origin: 'http://fixture.test', apiBase: '/api/v1', userId: null, sessionGeneration: 4,
    }, { page: 1, page_size: 5 })
    expect(options.enabled).toBe(false)
    await expect(view.client.fetchQuery(options)).rejects.toThrow('用户尚未确认')
    expect(transactionApi.getList).not.toHaveBeenCalled()
    expect(view.entry.hasLoaded.value).toBe(false)
  })

  it('keeps ordinary page responses separate from infinite list pages with the same parameters', async () => {
    vi.mocked(transactionApi.getList).mockResolvedValue(page('first', 30))
    const view = list({ keyword: '午餐' })
    await vi.waitFor(() => expect(view.entry.hasLoaded.value).toBe(true))
    const identity = view.client.getQueryCache().findAll()[0]!.queryKey[1] as Parameters<typeof transactionQueries.list>[0]
    const result = await view.client.fetchQuery(transactionQueries.list(identity, { page: 1, page_size: 20, keyword: '午餐' }))
    expect(result.list[0]?.id).toBe('first')
    expect(view.entry.transactions.value.map(item => item.id)).toEqual(['first'])
    expect(view.entry.total.value).toBe(30)
    expect(view.entry.hasMore.value).toBe(true)
    expect(transactionApi.getList).toHaveBeenCalledTimes(2)
  })

  it('automatically reads the URL query once through a cancellable owner-bound query', async () => {
    vi.mocked(transactionApi.getList).mockResolvedValue(page('first'))
    const view = list({ keyword: '午餐' })
    await vi.waitFor(() => expect(view.entry.transactions.value[0]?.id).toBe('first'))
    expect(transactionApi.getList).toHaveBeenCalledTimes(1)
    const [params, options] = vi.mocked(transactionApi.getList).mock.calls[0] as any
    expect(params.keyword).toBe('午餐')
    expect(options._sessionGeneration).toBe(1)
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(view.client.getQueryCache().findAll().map(query => query.queryKey[2])).toContain('transactions')
  })

  it('preserves a same-owner last result after a new filter fails and blocks loading old pages', async () => {
    vi.mocked(transactionApi.getList).mockResolvedValueOnce(page('old', 30))
    const view = list()
    await vi.waitFor(() => expect(view.entry.hasLoaded.value).toBe(true))
    vi.mocked(transactionApi.getList).mockRejectedValueOnce(Error('offline'))
    view.filters.value = { keyword: 'new' }
    await vi.waitFor(() => expect(view.entry.loadError.value).not.toBe(''))
    expect(view.entry.transactions.value.map(item => item.id)).toEqual(['old'])
    expect(view.entry.loadedQueryKey.value).not.toBe(view.entry.currentQueryKey.value)
    expect(view.entry.canLoadMore.value).toBe(false)
    await view.entry.loadMore()
    expect(transactionApi.getList).toHaveBeenCalledTimes(2)
  })

  it('cancels a superseded filter and ignores its late reply', async () => {
    const old = deferred<any>()
    vi.mocked(transactionApi.getList).mockReturnValueOnce(old.promise).mockResolvedValueOnce(page('current'))
    const view = list({ keyword: 'old' })
    await vi.waitFor(() => expect(transactionApi.getList).toHaveBeenCalledTimes(1))
    const options = vi.mocked(transactionApi.getList).mock.calls[0]![1] as any
    view.filters.value = { keyword: 'current' }
    await vi.waitFor(() => expect(view.entry.transactions.value[0]?.id).toBe('current'))
    expect(options.signal.aborted).toBe(true)
    old.resolve(page('late'))
    await flushWork()
    expect(view.entry.transactions.value[0]?.id).toBe('current')
  })

  it('never displays another owner result or treats unknown ownership as an empty success', async () => {
    vi.mocked(transactionApi.getList).mockResolvedValue(page('owner-7'))
    const view = list()
    await vi.waitFor(() => expect(view.entry.hasLoaded.value).toBe(true))
    view.session.userId = null
    view.session.sessionGeneration++
    await flushWork()
    expect(view.entry.transactions.value).toEqual([])
    expect(view.entry.hasLoaded.value).toBe(false)
    expect(view.entry.loadError.value).toContain('用户')
    await view.entry.loadTransactions()
    expect(transactionApi.getList).toHaveBeenCalledTimes(1)
    view.session.userId = 8
    vi.mocked(transactionApi.getList).mockRejectedValue(Error('offline'))
    await vi.waitFor(() => expect(transactionApi.getList).toHaveBeenCalledTimes(2))
    expect(view.entry.hasLoaded.value).toBe(false)
    expect(view.entry.transactions.value).toEqual([])
  })

  it('preserves the loaded page after a pagination failure and retries only that GET', async () => {
    vi.mocked(transactionApi.getList).mockResolvedValueOnce(page('first', 30)).mockRejectedValueOnce(Error('offline'))
    const view = list()
    await vi.waitFor(() => expect(view.entry.hasLoaded.value).toBe(true))
    await view.entry.loadMore()
    expect(view.entry.transactions.value[0]?.id).toBe('first')
    expect(view.entry.loadMoreError.value).not.toBe('')
    expect(transactionApi.getList).toHaveBeenCalledTimes(2)
    vi.mocked(transactionApi.getList).mockResolvedValueOnce(page('second', 30))
    await view.entry.loadMore()
    expect(view.entry.transactions.value.map(item => item.id)).toEqual(['first', 'second'])
    expect(vi.mocked(transactionApi.getList).mock.calls[2]![0]?.page).toBe(2)
  })

  it('hides the old owner synchronously before the next owner query is scheduled', async () => {
    vi.mocked(transactionApi.getList).mockResolvedValueOnce(page('owner-7')).mockRejectedValueOnce(Error('offline'))
    const view = list()
    await vi.waitFor(() => expect(view.entry.hasLoaded.value).toBe(true))
    view.session.userId = 8
    view.session.sessionGeneration++
    expect(view.entry.transactions.value).toEqual([])
    expect(view.entry.hasLoaded.value).toBe(false)
    await vi.waitFor(() => expect(transactionApi.getList).toHaveBeenCalledTimes(2))
    expect(view.entry.transactions.value).toEqual([])
  })
})
