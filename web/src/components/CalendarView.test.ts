import dayjs from 'dayjs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, deferred, flushWork } from '@/test/transactionComponent'
import { statisticsApi, statisticsQueries } from '@/modules/statistics'

function calendar(initialDate = '2028-01', hideAmounts = false) {
  return componentScript('modules/transactions/TransactionCalendar.vue', [
    'currentDate', 'selectedDate', 'focusedDate', 'calendarDays', 'handleDayKeydown', 'dayLabel', 'prevMonth', 'nextMonth', 'selectDate',
  ], {
    '@/modules/statistics': { statisticsQueries },
  }, { initialDate, preview: true, hideAmounts })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function liveCalendar(getTrend: (month: string) => Promise<unknown>) {
  vi.spyOn(statisticsApi, 'getTrend').mockImplementation(getTrend as typeof statisticsApi.getTrend)
  return componentScript('modules/transactions/TransactionCalendar.vue', [
    'loadData', 'dayLabel', 'prevMonth', 'nextMonth',
  ], {
    '@/modules/statistics': { statisticsQueries },
  }, { initialDate: '2028-01' })
}

describe('calendar amount availability', () => {
  it('does not announce cleared amounts as zero after leaving and returning to a failed month', async () => {
    const february = deferred()
    const getTrend = vi.fn()
      .mockResolvedValueOnce({ items: [{ date: '2028-01-20', income: 8000, expense: 36, balance: 7964 }] })
      .mockReturnValueOnce(february.promise)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ items: [{ date: '2028-01-20', income: 9000, expense: 48, balance: 8952 }] })
    const view = liveCalendar(getTrend)
    const date = dayjs('2028-01-20')
    try {
      await flushWork()
      expect(view.entry.dayLabel(date)).toContain('收入 8,000.00 元')
      view.entry.nextMonth()
      await flushWork()
      view.entry.prevMonth()
      await flushWork()
      expect(view.entry.dayLabel(date)).toContain('金额暂不可用')
      expect(view.entry.dayLabel(date)).not.toMatch(/收入|支出|上次加载结果/)
      february.resolve({ items: [{ date: '2028-02-20', income: 100, expense: 0, balance: 100 }] })
      await flushWork()
      expect(view.entry.dayLabel(date)).toContain('金额暂不可用')
      expect(await view.entry.loadData()).toBe('success')
      expect(view.entry.dayLabel(date)).toContain('收入 9,000.00 元，支出 48.00 元')
    } finally {
      view.unmount()
    }
  })

  it('announces the retained snapshot when a same-month refresh fails', async () => {
    const getTrend = vi.fn()
      .mockResolvedValueOnce({ items: [{ date: '2028-01-20', income: 8000, expense: 36, balance: 7964 }] })
      .mockRejectedValueOnce(new Error('offline'))
    const view = liveCalendar(getTrend)
    try {
      await flushWork()
      expect(await view.entry.loadData()).toBe('failed')
      expect(view.entry.dayLabel(dayjs('2028-01-20'))).toContain('收入 8,000.00 元，支出 36.00 元，上次加载结果')
    } finally {
      view.unmount()
    }
  })
})

describe('calendar keyboard dates', () => {
  it.each([
    ['2028-01', '2028-01-31', 'PageDown', '2028-02-29'],
    ['2027-01', '2027-01-31', 'PageDown', '2027-02-28'],
    ['2028-03', '2028-03-31', 'PageUp', '2028-02-29'],
    ['2027-12', '2027-12-31', 'ArrowRight', '2028-01-01'],
    ['2028-01', '2028-01-01', 'ArrowLeft', '2027-12-31'],
    ['2028-01', '2028-01-01', 'ArrowUp', '2027-12-25'],
    ['2028-01', '2028-01-30', 'ArrowDown', '2028-02-06'],
    ['2028-01', '2028-01-05', 'Home', '2028-01-02'],
    ['2028-01', '2028-01-05', 'End', '2028-01-08'],
    ['2028-01', '2028-01-02', 'Home', '2028-01-02'],
  ])('%s moves %s with %s to %s without selecting', async (month, from, key, expected) => {
    const view = calendar(month)
    const before = view.entry.selectedDate.value
    const event = { key, preventDefault: vi.fn() } as unknown as KeyboardEvent
    await view.entry.handleDayKeydown(event, dayjs(from))
    expect(view.entry.focusedDate.value).toBe(expected)
    expect(view.entry.currentDate.value.format('YYYY-MM')).toBe(expected.slice(0, 7))
    expect(view.entry.selectedDate.value).toBe(before)
    expect(view.emitted.filter(event => event[0] === 'select')).toEqual([])
    expect(view.entry.calendarDays.value.some((day: { dateStr: string }) => day.dateStr === expected)).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    view.unmount()
  })

  it.each([
    { key: 'Tab' },
    { key: 'Enter' },
    { key: ' ' },
    { key: 'ArrowLeft', altKey: true },
    { key: 'ArrowRight', metaKey: true },
    { key: 'PageUp', ctrlKey: true },
  ])('preserves browser and native button behavior for %j', async keys => {
    const view = calendar()
    const before = view.entry.focusedDate.value
    const event = { ...keys, preventDefault: vi.fn() } as unknown as KeyboardEvent
    await view.entry.handleDayKeydown(event, dayjs('2028-01-05'))
    expect(view.entry.focusedDate.value).toBe(before)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(view.emitted).toEqual([])
    view.unmount()
  })

  it('keeps one reachable date when month navigation leaves the selected day behind', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2028-01-31T12:00:00+08:00'))
    const view = calendar()
    expect(view.entry.focusedDate.value).toBe('2028-01-31')
    view.entry.nextMonth()
    await flushWork()
    expect(view.entry.focusedDate.value).toBe('2028-02-01')
    expect(view.entry.selectedDate.value).toBe('2028-01-31')
    const reachable = view.entry.calendarDays.value.filter((day: { dateStr: string }) => day.dateStr === view.entry.focusedDate.value)
    expect(reachable).toHaveLength(1)
    view.entry.selectDate(dayjs('2028-03-01'))
    await flushWork()
    expect(view.entry.focusedDate.value).toBe('2028-03-01')
    expect(view.emitted).toContainEqual(['select', '2028-03-01'])
    expect(view.emitted).toContainEqual(['month-change', '2028-03'])
    view.unmount()
  })

  it('uses complete amounts in accessible names and respects amount privacy', () => {
    const view = calendar()
    const date = dayjs('2028-01-20')
    expect(view.entry.dayLabel(date)).toMatch(/2028年1月20日.*收入 8,000\.00 元，支出 36\.00 元/)
    view.props.hideAmounts = true
    expect(view.entry.dayLabel(date)).toMatch(/2028年1月20日.*金额已隐藏/)
    expect(view.entry.dayLabel(date)).not.toMatch(/8,000|36\.00/)
    view.unmount()
  })
})
