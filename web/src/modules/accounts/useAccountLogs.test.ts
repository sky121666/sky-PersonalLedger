// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, reactive, ref } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { accountLogApi } from './logApi'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient } from '@/platform/query'
import { deferred } from '@/test/componentScript'
import { useAccountLogs } from './useAccountLogs'

const disposals: (() => void)[] = []
const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const response = (ids: string[], total = ids.length, page = 1) => ({
  list: ids.map(id => ({ id })), total, page, page_size: 2,
})

function host(scope = ref<string | undefined | null>('a')) {
  const client = createLedgerQueryClient()
  let state!: ReturnType<typeof useAccountLogs>
  const wrapper = mount(defineComponent({
    setup() {
      state = useAccountLogs(scope, 2)
      const content = computed(() => state.logs.value.map(row => row.id).join(','))
      return () => h('div', content.value)
    },
  }), { global: { plugins: [[VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { wrapper.unmount(); client.clear() })
  return { scope, client, wrapper, get state() { return state } }
}

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({
    accessToken: 'fixture',
    get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => true, clearSession() {}, onExpired() {},
  })
  vi.spyOn(accountLogApi, 'getAll').mockResolvedValue(response([]) as never)
  vi.spyOn(accountLogApi, 'getByAccountId').mockResolvedValue(response([]) as never)
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

describe('mounted account log query', () => {
  it('waits for a confirmed owner and distinguishes disabled scope from the all-account route', async () => {
    session.userId = null
    const view = host()
    await flushPromises()
    expect(accountLogApi.getByAccountId).not.toHaveBeenCalled()
    session.userId = 7
    await flushPromises()
    expect(accountLogApi.getByAccountId).toHaveBeenCalledWith('a', { page: 1, page_size: 2 },
      expect.objectContaining({ _sessionGeneration: 3, signal: expect.any(AbortSignal) }))
    view.scope.value = null
    await flushPromises()
    expect(view.state.logs.value).toEqual([])
    expect(accountLogApi.getAll).not.toHaveBeenCalled()
    view.scope.value = undefined
    await flushPromises()
    expect(accountLogApi.getAll).toHaveBeenCalledWith({ page: 1, page_size: 2 },
      expect.objectContaining({ _sessionGeneration: 3, signal: expect.any(AbortSignal) }))
  })

  it('keeps loaded rows when the next page fails and retries that exact page without automatic retries', async () => {
    vi.mocked(accountLogApi.getByAccountId)
      .mockResolvedValueOnce(response(['1'], 3) as never)
      .mockRejectedValueOnce(Error('fixture offline'))
      .mockResolvedValueOnce(response(['2', '3'], 3, 2) as never)
    const view = host()
    await flushPromises()
    await view.state.more()
    await flushPromises()
    expect(view.wrapper.text()).toBe('1')
    expect(view.state.failedPage.value).toBe(2)
    expect(view.state.failed.value).toBe(true)
    expect(accountLogApi.getByAccountId).toHaveBeenCalledTimes(2)
    await view.state.retry()
    await flushPromises()
    expect(vi.mocked(accountLogApi.getByAccountId).mock.calls[2]?.[1]).toEqual({ page: 2, page_size: 2 })
    expect(view.wrapper.text()).toBe('1,2,3')
    expect(view.state.failed.value).toBe(false)
    expect(view.state.hasMore.value).toBe(false)
  })

  it('retains every loaded row on refresh failure and replaces pages only when refresh succeeds', async () => {
    vi.mocked(accountLogApi.getByAccountId)
      .mockResolvedValueOnce(response(['1'], 3) as never)
      .mockResolvedValueOnce(response(['2', '3'], 3, 2) as never)
      .mockRejectedValueOnce(Error('fixture offline'))
      .mockResolvedValueOnce(response(['new'], 2) as never)
    const view = host()
    await flushPromises()
    await view.state.more()
    await view.state.reload()
    await flushPromises()
    expect(view.wrapper.text()).toBe('1,2,3')
    expect(view.state.failedPage.value).toBe(1)
    await view.state.retry()
    await flushPromises()
    expect(view.wrapper.text()).toBe('new')
    expect(view.state.hasMore.value).toBe(true)
  })

  it('aborts obsolete account reads and never displays their late result', async () => {
    const slow = deferred()
    vi.mocked(accountLogApi.getByAccountId).mockReturnValueOnce(slow.promise)
      .mockResolvedValue(response(['b']) as never)
    const view = host()
    await nextTick()
    const signal = vi.mocked(accountLogApi.getByAccountId).mock.calls[0]?.[2]?.signal
    expect(signal).toBeInstanceOf(AbortSignal)
    view.scope.value = 'b'
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    slow.resolve(response(['a']))
    await flushPromises()
    expect(view.wrapper.text()).toBe('b')
  })

  it('uses the identity captured in the query key even if an old query function is dispatched later', async () => {
    const view = host()
    await flushPromises()
    const query = view.client.getQueryCache().getAll()[0]!
    expect(query).toBeDefined()
    const queryFn = query.options.queryFn
    session.sessionGeneration = 4
    await flushPromises()
    expect(typeof queryFn).toBe('function')
    if (typeof queryFn !== 'function') throw Error('missing real query function')
    const controller = new AbortController()
    await queryFn({ queryKey: query.queryKey, signal: controller.signal, pageParam: 1, client: view.client, direction: 'forward', meta: undefined } as never)
    expect(accountLogApi.getByAccountId).toHaveBeenLastCalledWith('a', { page: 1, page_size: 2 },
      { signal: controller.signal, _sessionGeneration: 3 })
  })
})
