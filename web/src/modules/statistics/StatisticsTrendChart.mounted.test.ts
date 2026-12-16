// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import StatisticsTrendChart from './StatisticsTrendChart.vue'

const disposals: (() => void)[] = []
afterEach(() => disposals.splice(0).forEach(dispose => dispose()))
async function transactionRouter() {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/statistics', component: { template: '<div />' } },
    { path: '/transactions', component: { template: '<div />' } },
  ] })
  await router.push('/statistics')
  return router
}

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
  // A query change invalidates the old series even if its rows are still cached.
  await view.setProps({ ready: false, loading: true })
  expect(view.find('[data-trend-day]').exists()).toBe(false)
  expect(view.find('[role="tooltip"]').exists()).toBe(false)
  expect(view.get('[role="status"]').text()).toContain('统计加载中')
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
  const view = mount(StatisticsTrendChart, { attachTo: document.body,
    global: { plugins: [await transactionRouter()] }, props: {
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
  const view = mount(StatisticsTrendChart, { global: { plugins: [await transactionRouter()] }, props: {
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

it('shows dated amounts for a sparse month and links only the highest expense day', async () => {
  const view = mount(StatisticsTrendChart, {
    attachTo: document.body,
    global: { plugins: [await transactionRouter()] },
    props: { month: '2026-09', ready: true, loading: false, compact: true, series: 'expense', items: [
      { date: '2026-09-05', income: 0, expense: 20, balance: -20 },
      { date: '2026-09-18', income: 50, expense: 100, balance: -50 },
    ] },
  })
  disposals.push(() => view.unmount())
  expect(view.find('.statistics-trend-plot').exists()).toBe(false)
  expect(view.findAll('.statistics-sparse-row')).toHaveLength(2)
  expect(view.get('.statistics-sparse').text()).toContain('9月5日')
  expect(view.get('.statistics-sparse').text()).toContain('¥20.00')
  const link = view.get('[data-drilldown-day="2026-09-18"]')
  expect(link.attributes('aria-label')).toContain('9月18日')
  expect(link.attributes('href')).toContain('/transactions')
  expect(link.attributes('href')).toContain('from_day=2026-09-18')
  expect(view.find('[data-drilldown-day="2026-09-05"]').exists()).toBe(false)
})

it('focuses the day link by keyboard and keeps it operable by touch', async () => {
  const view = mount(StatisticsTrendChart, {
    attachTo: document.body,
    global: { plugins: [await transactionRouter()] },
    props: { month: '2026-09', ready: true, loading: false, compact: true, items: [
      { date: '2026-09-09', income: 0, expense: 40, balance: -40 },
    ] },
  })
  disposals.push(() => view.unmount())
  const list = view.get('.statistics-sparse')
  await list.trigger('keydown', { key: 'ArrowRight' })
  const link = view.get('[data-drilldown-day="2026-09-09"]')
  expect(document.activeElement).toBe(link.element)
  expect(link.element.tagName).toBe('A')
})

it('hides income bars, tooltip and legend for the expense-only series', async () => {
  const view = mount(StatisticsTrendChart, { global: { plugins: [await transactionRouter()] }, props: {
    month: '2026-09', ready: true, loading: false, series: 'expense',
    items: [{ date: '2026-09-05', income: 88, expense: 20, balance: -68 }],
  } })
  disposals.push(() => view.unmount())
  const day = view.get('[data-trend-day="2026-09-05"]')
  expect(day.findAll('.statistics-bar')).toHaveLength(1)
  expect(day.attributes('aria-label')).not.toContain('收入')
  await day.trigger('focus')
  expect(view.get('[role="tooltip"]').text()).toContain('支出 ¥20.00')
  expect(view.get('[role="tooltip"]').text()).not.toContain('收入')
  expect(view.find('.statistics-legend').exists()).toBe(false)
  expect(view.get('.statistics-trend').classes()).toContain('is-single')
})

it('offers a compact drillable expense peak in the normal expense chart', async () => {
  const view = mount(StatisticsTrendChart, {
    attachTo: document.body,
    global: { plugins: [await transactionRouter()] },
    props: { month: '2026-09', ready: true, loading: false, series: 'expense', items: [
      { date: '2026-09-05', income: 0, expense: 20, balance: -20 },
      { date: '2026-09-18', income: 0, expense: 100, balance: -100 },
      { date: '2026-09-20', income: 0, expense: 30, balance: -30 },
    ] },
  })
  disposals.push(() => view.unmount())
  expect(view.find('.statistics-trend-plot').exists()).toBe(true)
  const link = view.get('[data-drilldown-day="2026-09-18"]')
  expect(link.text()).toBe('支出峰值 9月18日 · ¥100.00')
  expect(link.attributes('href')).toContain('/transactions')
  expect(link.attributes('href')).toContain('from_day=2026-09-18')
  expect(view.findAll('[data-drilldown-day]')).toHaveLength(1)
})

it('offers the same peak link when both series are shown but never in income mode', async () => {
  const router = await transactionRouter()
  const both = mount(StatisticsTrendChart, {
    attachTo: document.body,
    global: { plugins: [router] },
    props: { month: '2026-09', ready: true, loading: false, series: 'both', items: [
      { date: '2026-09-05', income: 200, expense: 20, balance: 180 },
      { date: '2026-09-18', income: 50, expense: 100, balance: -50 },
    ] },
  })
  disposals.push(() => both.unmount())
  expect(both.get('[data-drilldown-day="2026-09-18"]').text()).toContain('支出峰值 9月18日 · ¥100.00')
  expect(both.find('.statistics-legend').exists()).toBe(true)

  const income = mount(StatisticsTrendChart, {
    attachTo: document.body,
    global: { plugins: [await transactionRouter()] },
    props: { month: '2026-09', ready: true, loading: false, series: 'income', items: [
      { date: '2026-09-05', income: 20, expense: 100, balance: -80 },
      { date: '2026-09-18', income: 50, expense: 0, balance: 50 },
    ] },
  })
  disposals.push(() => income.unmount())
  expect(income.find('[data-drilldown-day]').exists()).toBe(false)
  expect(income.find('.statistics-peak-link').exists()).toBe(false)
})

it('does not offer a peak link when no expense was recorded', async () => {
  const view = mount(StatisticsTrendChart, { props: {
    month: '2026-09', ready: true, loading: false, series: 'expense',
    items: [{ date: '2026-09-05', income: 200, expense: 0, balance: 200 }],
  } })
  disposals.push(() => view.unmount())
  expect(view.find('.statistics-peak-link').exists()).toBe(false)
})

it('keeps only in-series days when the sparse view is income-only', () => {
  const view = mount(StatisticsTrendChart, { props: {
    month: '2026-09', ready: true, loading: false, compact: true, series: 'income',
    items: [
      { date: '2026-09-05', income: 0, expense: 100, balance: -100 },
      { date: '2026-09-18', income: 50, expense: 0, balance: 50 },
    ],
  } })
  disposals.push(() => view.unmount())
  expect(view.findAll('.statistics-sparse-row')).toHaveLength(1)
  expect(view.get('.statistics-sparse').text()).toContain('9月18日')
  expect(view.get('.statistics-sparse').text()).toContain('收入 ¥50.00')
  expect(view.get('.statistics-sparse').text()).not.toContain('支出')
})
