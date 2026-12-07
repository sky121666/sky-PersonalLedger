// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive, ref } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient, currentQueryIdentity } from '@/platform/query'
import { deferred } from '@/test/componentScript'
import { accountApi } from './api'
import { useAccount, useAccounts } from './queries'
import { accountQueries } from './index'

const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const disposals: (() => void)[] = []

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({ accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => true, clearSession() {}, onExpired() {} })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(accountApi, 'getById').mockImplementation(async id => ({ id } as never))
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

function host(id = ref<string | undefined>('a')) {
  const client = createLedgerQueryClient()
  let detail!: ReturnType<typeof useAccount>
  let list!: ReturnType<typeof useAccounts>
  const wrapper = mount(defineComponent({
    setup() {
      detail = useAccount(id)
      list = useAccounts(true)
      return () => h('div', detail.data.value?.id ?? 'pending')
    },
  }), { global: { plugins: [[VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { wrapper.unmount(); client.clear() })
  return { id, client, wrapper, get detail() { return detail }, get list() { return list } }
}

describe('account list and detail queries', () => {
  it('shares public query options with fetchQuery without issuing another fresh read', async () => {
    const view = host()
    await flushPromises()
    const options = accountQueries.list(currentQueryIdentity(), true)
    const result = await view.client.fetchQuery(options)
    expect(result).toEqual(view.list.data.value)
    expect(view.client.getQueryData(options.queryKey)).toEqual(result)
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
  })

  it('rejects an imperative fetch for an unconfirmed identity before any HTTP dispatch', async () => {
    session.userId = null
    const view = host()
    await expect(view.client.fetchQuery(accountQueries.list(currentQueryIdentity()))).rejects.toThrow('当前用户尚未确认')
    expect(accountApi.getList).not.toHaveBeenCalled()
  })
  it('does not dispatch either read before a confirmed owner and does not fetch missing account detail', async () => {
    session.userId = null
    const view = host(ref(undefined))
    await flushPromises()
    expect(accountApi.getList).not.toHaveBeenCalled()
    expect(accountApi.getById).not.toHaveBeenCalled()
    expect(view.list.isPending.value).toBe(true)
    session.userId = 7
    await flushPromises()
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
    expect(accountApi.getById).not.toHaveBeenCalled()
  })

  it('clears the prior account immediately and aborts its pending read on account navigation', async () => {
    const pending = deferred()
    vi.mocked(accountApi.getById).mockReturnValueOnce(pending.promise)
    const view = host()
    await flushPromises()
    const signal = vi.mocked(accountApi.getById).mock.calls[0]?.[1]?.signal
    view.id.value = 'b'
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(view.wrapper.text()).toBe('b')
    pending.resolve({ id: 'a' })
    await flushPromises()
    expect(view.wrapper.text()).toBe('b')
    view.id.value = undefined
    await flushPromises()
    expect(view.detail.data.value).toBeUndefined()
  })

  it('binds both captured query functions to the original generation and aborts detail on unmount', async () => {
    const view = host()
    await flushPromises()
    const queries = view.client.getQueryCache().getAll().map(query => ({
      queryKey: query.queryKey, queryFn: query.options.queryFn,
    }))
    session.sessionGeneration = 4
    await flushPromises()
    const controller = new AbortController()
    for (const query of queries) {
      if (typeof query.queryFn !== 'function') throw Error('missing real query function')
      await query.queryFn({ client: view.client, queryKey: query.queryKey, signal: controller.signal, meta: undefined } as never)
    }
    expect(accountApi.getList).toHaveBeenLastCalledWith(true, { _sessionGeneration: 3, signal: controller.signal })
    expect(accountApi.getById).toHaveBeenLastCalledWith('a', { _sessionGeneration: 3, signal: controller.signal })
    const pending = deferred()
    vi.mocked(accountApi.getById).mockReturnValue(pending.promise)
    const refreshing = view.detail.refetch()
    const signal = vi.mocked(accountApi.getById).mock.calls[vi.mocked(accountApi.getById).mock.calls.length - 1]?.[1]?.signal
    view.wrapper.unmount()
    expect(signal?.aborted).toBe(true)
    pending.resolve({ id: 'a' })
    await refreshing
  })
})
