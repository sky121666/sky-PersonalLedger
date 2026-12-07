// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { useQuery, VueQueryPlugin } from '@tanstack/vue-query'
import { statisticsApi, statisticsQueries, type TrendResponse } from '@/modules/statistics'
import { createLedgerQueryClient, currentQueryIdentity, invalidateLedgerChange } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { deferred } from '@/test/componentScript'
import TransactionCalendar from './TransactionCalendar.vue'

const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const disposals: (() => void)[] = []

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({
    accessToken: 'fixture',
    get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => false,
    clearSession() {},
    onExpired() {},
  })
  vi.spyOn(statisticsApi, 'getTrend').mockResolvedValue(trend('2028-01'))
})

afterEach(() => {
  disposals.splice(0).reverse().forEach(dispose => dispose())
  vi.restoreAllMocks()
})

function trend(month: string, income = 8000, expense = 36): TrendResponse {
  return {
    items: [{ date: `${month}-20`, income, expense, balance: income - expense }],
    total_income: income,
    total_expense: expense,
  }
}

function host() {
  const client = createLedgerQueryClient()
  const identity = currentQueryIdentity()
  const plugins: [typeof VueQueryPlugin, { queryClient: typeof client }][] = [[VueQueryPlugin, { queryClient: client }]]
  disposals.push(() => { client.clear(); client.unmount() })
  return {
    client,
    identity,
    calendar(preview = false) {
      const wrapper = mount(TransactionCalendar, {
        props: { initialDate: '2028-01', preview },
        global: { plugins: [...plugins] },
      })
      disposals.push(() => wrapper.unmount())
      return wrapper
    },
    statistics() {
      const wrapper = mount(defineComponent({
        setup() {
          const query = useQuery(statisticsQueries.trend(identity, '2028-01'))
          return () => h('span', query.data.value?.total_income.toString() ?? 'loading')
        },
      }), { global: { plugins: [...plugins] } })
      disposals.push(() => wrapper.unmount())
      return wrapper
    },
  }
}

describe('calendar and public statistics trend subscriptions', () => {
  it('shares the in-flight trend and preserves another subscriber when changing month', async () => {
    const january = deferred<TrendResponse>()
    vi.mocked(statisticsApi.getTrend).mockImplementation(month =>
      month === '2028-01' ? january.promise : Promise.resolve(trend('2028-02', 200, 20)),
    )
    const view = host()
    const statistics = view.statistics()
    const calendar = view.calendar()
    await flushPromises()
    expect(statisticsApi.getTrend).toHaveBeenCalledTimes(1)
    const options = vi.mocked(statisticsApi.getTrend).mock.calls[0]![1]!
    expect(options).toMatchObject({ _sessionGeneration: 3, signal: expect.any(AbortSignal) })
    await calendar.get('button[aria-label^="下个月"]').trigger('click')
    await flushPromises()
    expect(options.signal?.aborted).toBe(false)
    january.resolve(trend('2028-01'))
    await flushPromises()
    expect(statistics.text()).toBe('8000')
    expect(view.client.getQueryData(statisticsQueries.trend(view.identity, '2028-01').queryKey)).toEqual(trend('2028-01'))
    expect(calendar.get('[data-date="2028-02-20"]').attributes('aria-label')).toContain('收入 200.00 元，支出 20.00 元')
    expect(statisticsApi.getTrend).toHaveBeenCalledTimes(2)
  })

  it('cancels an unobserved month and reports its late refresh as stale', async () => {
    const january = deferred<TrendResponse>()
    vi.mocked(statisticsApi.getTrend)
      .mockReturnValueOnce(january.promise)
      .mockResolvedValueOnce(trend('2028-02', 200, 20))
    const view = host()
    const calendar = view.calendar()
    await flushPromises()
    const options = vi.mocked(statisticsApi.getTrend).mock.calls[0]![1]!
    const refresh = calendar.vm.loadData()
    await calendar.get('button[aria-label^="下个月"]').trigger('click')
    await flushPromises()
    expect(options.signal?.aborted).toBe(true)
    expect(await refresh).toBe('stale')
    january.resolve(trend('2028-01', 99999))
    await flushPromises()
    expect(calendar.get('[data-date="2028-02-20"]').attributes('aria-label')).toContain('收入 200.00 元')
    expect(calendar.text()).not.toContain('99999')
  })

  it('does not announce an earlier cached month as loaded after its current read fails', async () => {
    const view = host()
    view.client.setQueryData(statisticsQueries.trend(view.identity, '2028-01').queryKey, trend('2028-01'))
    vi.mocked(statisticsApi.getTrend).mockRejectedValueOnce(Error('offline'))
    const calendar = view.calendar()
    await flushPromises()
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).toContain('金额暂不可用')
    expect(calendar.get('[role="alert"]').text()).toContain('尚无可用结果')
    expect(view.client.getQueryData(statisticsQueries.trend(view.identity, '2028-01').queryKey)).toEqual(trend('2028-01'))
  })

  it('keeps the current visit snapshot after a failed invalidation and retries only the trend', async () => {
    const view = host()
    const calendar = view.calendar()
    await flushPromises()
    vi.mocked(statisticsApi.getTrend).mockRejectedValueOnce(Error('offline'))
    await invalidateLedgerChange(view.client, view.identity, { kind: 'transaction', months: ['2028-01'] })
    await flushPromises()
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).toContain('收入 8,000.00 元，支出 36.00 元，上次加载结果')
    expect(calendar.get('[role="alert"]').text()).toContain('显示上次结果')
    vi.mocked(statisticsApi.getTrend).mockResolvedValueOnce(trend('2028-01', 9000, 48))
    await calendar.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).toContain('收入 9,000.00 元，支出 48.00 元')
    expect(calendar.find('[role="alert"]').exists()).toBe(false)
    expect(statisticsApi.getTrend).toHaveBeenCalledTimes(3)
  })

  it('hides the previous identity and blocks unknown ownership without claiming an empty success', async () => {
    const view = host()
    const calendar = view.calendar()
    await flushPromises()
    session.userId = null
    session.sessionGeneration++
    await flushPromises()
    expect(await calendar.vm.loadData()).toBe('failed')
    expect(statisticsApi.getTrend).toHaveBeenCalledTimes(1)
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).toContain('金额暂不可用')
    vi.mocked(statisticsApi.getTrend).mockRejectedValueOnce(Error('new owner offline'))
    session.userId = 8
    await flushPromises()
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).toContain('金额暂不可用')
    expect(calendar.get('[role="alert"]').text()).toContain('尚无可用结果')
    expect(vi.mocked(statisticsApi.getTrend).mock.calls[1]![1]).toMatchObject({ _sessionGeneration: 4 })
  })

  it('clears the previous generation snapshot and ignores its late response for the same user', async () => {
    const previous = deferred<TrendResponse>()
    const current = deferred<TrendResponse>()
    vi.mocked(statisticsApi.getTrend)
      .mockResolvedValueOnce(trend('2028-01'))
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise)
    const view = host()
    const calendar = view.calendar()
    await flushPromises()
    const refresh = calendar.vm.loadData()
    await flushPromises()
    const previousOptions = vi.mocked(statisticsApi.getTrend).mock.calls[1]![1]!
    session.sessionGeneration++
    await flushPromises()
    expect(previousOptions.signal?.aborted).toBe(true)
    expect(await refresh).toBe('stale')
    expect(calendar.findAll('.calendar-amount')).toHaveLength(0)
    previous.resolve(trend('2028-01', 99999))
    await flushPromises()
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).not.toContain('收入')
    current.resolve(trend('2028-01', 200, 20))
    await flushPromises()
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).toContain('收入 200.00 元，支出 20.00 元')
    expect(vi.mocked(statisticsApi.getTrend).mock.calls[2]![1]).toMatchObject({ _sessionGeneration: 4 })
  })

  it('joins a shared background refresh without cancelling another subscriber request', async () => {
    const view = host()
    const statistics = view.statistics()
    const calendar = view.calendar()
    await flushPromises()
    const changed = deferred<TrendResponse>()
    vi.mocked(statisticsApi.getTrend).mockReturnValueOnce(changed.promise)
    const invalidation = invalidateLedgerChange(view.client, view.identity, { kind: 'transaction', months: ['2028-01'] })
    await flushPromises()
    const options = vi.mocked(statisticsApi.getTrend).mock.calls[1]![1]!
    const refresh = calendar.vm.loadData()
    await flushPromises()
    expect(statisticsApi.getTrend).toHaveBeenCalledTimes(2)
    expect(options.signal?.aborted).toBe(false)
    changed.resolve(trend('2028-01', 9000, 48))
    expect(await refresh).toBe('success')
    await invalidation
    await flushPromises()
    expect(statistics.text()).toBe('9000')
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).toContain('收入 9,000.00 元，支出 48.00 元')
  })

  it('refreshes both subscribers once through the public transaction invalidation', async () => {
    const view = host()
    const statistics = view.statistics()
    const calendar = view.calendar()
    await flushPromises()
    expect(statisticsApi.getTrend).toHaveBeenCalledTimes(1)
    vi.mocked(statisticsApi.getTrend).mockResolvedValueOnce(trend('2028-01', 9000, 48))
    await invalidateLedgerChange(view.client, view.identity, { kind: 'transaction', months: ['2028-01'] })
    await flushPromises()
    expect(statistics.text()).toBe('9000')
    expect(calendar.get('[data-date="2028-01-20"]').attributes('aria-label')).toContain('收入 9,000.00 元，支出 48.00 元')
    expect(statisticsApi.getTrend).toHaveBeenCalledTimes(2)
  })

  it('keeps preview local without reading or clearing a shared trend cache', async () => {
    const view = host()
    view.client.setQueryData(statisticsQueries.trend(view.identity, '2028-01').queryKey, trend('2028-01', 10))
    const calendar = view.calendar(true)
    await calendar.get('button[aria-label^="下个月"]').trigger('click')
    await flushPromises()
    expect(await calendar.vm.loadData()).toBe('success')
    expect(statisticsApi.getTrend).not.toHaveBeenCalled()
    expect(calendar.get('[data-date="2028-02-20"]').attributes('aria-label')).toContain('收入 8,000.00 元')
    expect(view.client.getQueryData(statisticsQueries.trend(view.identity, '2028-01').queryKey)).toEqual(trend('2028-01', 10))
  })
})
