import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { InternalAxiosRequestConfig } from 'axios'
import { deferred } from '@/test/componentScript'
import { homeQueryHarness } from '../homeQueryHarness.test-support'
import { useHomeSpending, type SpendingView } from './spending'

let host: ReturnType<typeof homeQueryHarness>
beforeEach(() => { host = homeQueryHarness() })
afterEach(() => host.dispose())

describe('首页支出去向', () => {
  it('按需加载分类，先合并未分类再按金额选前四项，退出后移除数据', async () => {
    const view = ref<SpendingView>()
    host.fixtures['/statistics/categories'] = { total: 100, items: [
      { category_id: '', amount: 20, count: 1 }, { category_id: 'small', amount: 5 },
      { category_id: 'travel', amount: 25 }, { category_id: 'food', amount: 27 },
      { category_id: 'other', amount: 13 }, { category_id: null, amount: 10, count: 2 },
    ] }
    const { state } = host.run(() => useHomeSpending(ref('2026-10-28'), () => view.value))
    await nextTick()
    expect(host.requests).toHaveLength(0)
    view.value = 'categories'
    await vi.waitFor(() => expect(state.value?.phase).toBe('ready'))
    expect(host.requests.map(r => r.url)).toEqual(['/statistics/categories'])
    expect(host.requests[0]?.params).toMatchObject({ type: 'expense', month: '2026-10' })
    expect(state.value?.categories.map(row => row.amount)).toEqual([30, 27, 25, 13])
    expect(state.value?.remaining?.map(row => row.amount)).toEqual([5])
    expect(state.value?.categories[0]).toMatchObject({ percentage: 30, count: 3 })
    host.session.userId = null
    await nextTick()
    expect(state.value).toBeUndefined()
  })

  it('跨年等两个自然月就绪才补零，点击日与峰值按同一日历顺序', async () => {
    const previous = deferred()
    host.fixtures['/statistics/trend'] = (config: InternalAxiosRequestConfig) =>
      config.params.month === '2025-12' ? previous.promise : { items: [{ date: '2026-01-02', expense: 120 }] }
    const { state } = host.run(() => useHomeSpending(ref('2026-01-03'), () => 'week'))
    await vi.waitFor(() => expect(host.requests).toHaveLength(2))
    expect(host.requests.map(r => r.params.month).sort()).toEqual(['2025-12', '2026-01'])
    expect(state.value).toMatchObject({ phase: 'loading', days: [] })
    previous.resolve({ items: [{ date: '2025-12-27', expense: 500 }, { date: '2025-12-31', expense: 60 }] })
    await vi.waitFor(() => expect(state.value?.phase).toBe('ready'))
    expect(state.value?.days.map(row => row.height)).toEqual([0, 0, 0, 50, 0, 100, 0])
    expect(state.value?.days[0]?.date).toBe('2025-12-28')
    expect(state.value?.days[6]?.date).toBe('2026-01-03')
  })

  it('任一月失败不显示假零，恢复后再显示七天数据', async () => {
    host.fixtures['/statistics/trend'] = (config: InternalAxiosRequestConfig) => {
      if (config.params.month === '2024-02') throw Error('missing month')
      return { items: [] }
    }
    const { state, reload } = host.run(() => useHomeSpending(ref('2024-03-01'), () => 'week'))
    await vi.waitFor(() => expect(state.value?.phase).toBe('error'))
    expect(state.value?.days).toEqual([])
    host.fixtures['/statistics/trend'] = { items: [] }
    await reload()
    expect(state.value?.phase).toBe('ready')
    expect(state.value?.days[5]).toEqual({ date: '2024-02-29', expense: 0, height: 0 })
  })
})
