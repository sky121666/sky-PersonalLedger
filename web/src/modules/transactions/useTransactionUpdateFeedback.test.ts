import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useTransactionUpdateFeedback } from './useTransactionUpdateFeedback'
import type { Transaction } from './api'

function record(id: string, amount: number) { return { id, amount, remark: '', type: 'expense' } as Transaction }

afterEach(() => vi.useRealTimers())
describe('明细更新反馈', () => {
  it('只提示同一查询内已有记录的变化，不强调首次加载或翻页', async () => {
    vi.useFakeTimers()
    const scope = effectScope()
    const rows = ref([record('a', 10)])
    const key = ref('month-a')
    const ready = ref(true)
    const changed = scope.run(() => useTransactionUpdateFeedback(rows, key, ready))!
    expect([...changed.value]).toEqual([])
    rows.value = [record('a', 10), record('b', 20)]
    await nextTick()
    expect([...changed.value]).toEqual([])
    rows.value = [record('a', 11), record('b', 20)]
    await nextTick()
    expect([...changed.value]).toEqual(['a'])
    vi.advanceTimersByTime(1200)
    expect([...changed.value]).toEqual([])
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('切换筛选、失败和身份清空不会把旧结果当作保存成功', async () => {
    const scope = effectScope()
    const rows = ref([record('a', 10)])
    const key = ref('first')
    const ready = ref(true)
    const changed = scope.run(() => useTransactionUpdateFeedback(rows, key, ready))!
    ready.value = false
    key.value = 'second'
    rows.value = [record('a', 20)]
    await nextTick()
    expect([...changed.value]).toEqual([])
    ready.value = true
    await nextTick()
    expect([...changed.value]).toEqual([])
    ready.value = false
    rows.value = []
    await nextTick()
    rows.value = [record('a', 30)]
    ready.value = true
    await nextTick()
    expect([...changed.value]).toEqual([])
    scope.stop()
  })
})
