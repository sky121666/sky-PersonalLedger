import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from './useToast'

beforeEach(() => { vi.useFakeTimers(); toast.clear() })
afterEach(() => { toast.clear(); vi.useRealTimers() })

describe('提示的阅读时间', () => {
  it('悬停和聚焦分别暂停，全部离开后只继续剩余时间', () => {
    const id = toast.success('已保存', 3000)
    vi.advanceTimersByTime(1000)
    toast.pause(id, 'pointer')
    toast.pause(id, 'focus')
    vi.advanceTimersByTime(5000)
    toast.resume(id, 'pointer')
    vi.advanceTimersByTime(5000)
    expect(toast.toasts.value).toHaveLength(1)
    toast.resume(id, 'focus')
    vi.advanceTimersByTime(1999)
    expect(toast.toasts.value).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(toast.toasts.value).toHaveLength(0)
  })

  it('后台暂停与手动关闭互不干扰，旧定时器不会删除新提示', () => {
    const first = toast.error('请求失败', 1000)
    toast.pause(first, 'hidden')
    vi.advanceTimersByTime(2000)
    expect(toast.toasts.value).toHaveLength(1)
    toast.remove(first)
    const next = toast.success('重新保存成功', 2000)
    toast.resume(first, 'hidden')
    vi.advanceTimersByTime(1000)
    expect(toast.toasts.value.map(item => item.id)).toEqual([next])
    toast.clear()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('显式常驻提示不会在继续计时后消失', () => {
    const id = toast.warning('需要核对', 0)
    toast.pause(id, 'focus')
    toast.resume(id, 'focus')
    vi.advanceTimersByTime(60000)
    expect(toast.toasts.value.map(item => item.id)).toEqual([id])
  })
})
