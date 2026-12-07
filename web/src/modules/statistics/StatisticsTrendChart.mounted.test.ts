// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import StatisticsTrendChart from './StatisticsTrendChart.vue'

const disposals: (() => void)[] = []
afterEach(() => disposals.splice(0).forEach(dispose => dispose()))

it('uses a compact empty state without manufactured calendar bars or a legend for an empty recorded month', () => {
  const view = mount(StatisticsTrendChart, { props: { month: '2026-10', items: [], ready: true, loading: false } })
  disposals.push(() => view.unmount())
  expect(view.find('[data-trend-day]').exists()).toBe(false)
  expect(view.find('.statistics-yaxis').exists()).toBe(false)
  expect(view.find('.statistics-legend').exists()).toBe(false)
  expect(view.text()).toContain('2026年10月')
  expect(view.text()).toContain('暂无已记收支')
})

it('keeps recorded zero values inspectable instead of treating them as missing data', async () => {
  const view = mount(StatisticsTrendChart, { props: {
    month: '2026-10', ready: true, loading: false,
    items: [{ date: '2026-10-05', income: 0, expense: 0, balance: 0 }],
  } })
  disposals.push(() => view.unmount())
  expect(view.find('.statistics-yaxis').exists()).toBe(true)
  await view.get('[data-trend-day="2026-10-05"]').trigger('focus')
  expect(view.get('[role="tooltip"]').text()).toContain('收入 ¥0.00')
  expect(view.get('[role="tooltip"]').text()).toContain('支出 ¥0.00')
})

it('does not describe a failed unready query as an empty month', () => {
  const view = mount(StatisticsTrendChart, { props: {
    month: '2026-10', items: [], ready: false, loading: false, failed: true,
  } })
  disposals.push(() => view.unmount())
  expect(view.text()).toContain('暂不可用')
  expect(view.text()).not.toContain('暂无已记收支')
  expect(view.find('.statistics-legend').exists()).toBe(false)
})

it('keeps the inspected keyboard day as the Tab entry after Escape and pointer hover', async () => {
  const view = mount(StatisticsTrendChart, { attachTo: document.body, props: {
    month: '2026-09', ready: true, loading: false,
    items: [{ date: '2026-09-05', income: 125, expense: 20, balance: 105 }],
  } })
  disposals.push(() => view.unmount())
  const day = view.get('[data-trend-day="2026-09-05"]')
  ;(day.element as HTMLElement).focus()
  await day.trigger('keydown', { key: 'Escape' })
  expect(view.find('[role="tooltip"]').exists()).toBe(false)
  expect(document.activeElement).toBe(day.element)
  expect(day.attributes('tabindex')).toBe('0')
  await view.get('[data-trend-day="2026-09-10"]').trigger('pointerenter', { pointerType: 'mouse' })
  expect(day.attributes('tabindex')).toBe('0')
})

it('uses compact unit labels for a large axis while keeping exact amounts in inspection', async () => {
  const view = mount(StatisticsTrendChart, { props: {
    month: '2026-09', ready: true, loading: false,
    items: [{ date: '2026-09-05', income: 123456789012.34, expense: 87654321.09, balance: 123369134691.25 }],
  } })
  disposals.push(() => view.unmount())
  expect(view.get('.statistics-yaxis').text()).toContain('亿')
  expect(view.get('.statistics-yaxis').text()).not.toContain('200,000,000,000')
  await view.get('[data-trend-day="2026-09-05"]').trigger('focus')
  expect(view.get('[role="tooltip"]').text()).toContain('收入 ¥123,456,789,012.34')
  expect(view.get('[role="tooltip"]').text()).toContain('支出 ¥87,654,321.09')
})
