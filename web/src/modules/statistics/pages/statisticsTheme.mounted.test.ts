// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { createLedgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { deferred } from '@/test/componentScript'
import { statisticsApi } from '../api'
import { provideStatisticsReadingPosition } from '../useStatisticsReadingPosition'
import StatisticsPage from './StatisticsPage.vue'

const disposals: (() => void)[] = []
const categories = { total: 125, items: [{ category_id: 'food', category_name: '历史餐饮', icon: 'utensils', color: '#34C759', amount: 125, percentage: 100, count: 1 }] }

beforeEach(() => {
  bindSessionPort({ accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(statisticsApi, 'getOverview').mockResolvedValue({
    income: 500, expense: 125, balance: 375, income_change: 0, expense_change: 0, daily_average: 4, transaction_count: 1,
  })
  vi.spyOn(statisticsApi, 'getCategoryStats').mockRejectedValueOnce(Error('unavailable')).mockResolvedValue(categories)
  vi.spyOn(statisticsApi, 'getTrend').mockResolvedValue({ items: [], total_income: 0, total_expense: 0 })
})

afterEach(async () => {
  disposals.splice(0).forEach(dispose => dispose())
  await flushPromises()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

async function page() {
  const client = createLedgerQueryClient()
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/statistics', component: StatisticsPage }] })
  await router.push('/statistics?month=2026-09&type=income')
  const view = mount(defineComponent({ setup() {
    provideStatisticsReadingPosition()
    return () => h(DesignSystemProvider, null, { default: () => h(RouterView) })
  } }), { attachTo: document.body, global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { view.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  return view
}

it('hits amount-weighted sectors, navigates small categories and clears inspection across types', async () => {
  const first = categories.items[0]!
  vi.mocked(statisticsApi.getCategoryStats).mockReset().mockResolvedValue({ total: 100, items: [
    { ...first, amount: 75, percentage: 50 },
    { ...first, amount: 25, percentage: 50, count: 3, category_id: '', category_name: '未分类', color: '#007AFF' },
  ] })
  const view = await page()
  const ring = view.get('.statistics-ring')
  const details = view.get('.statistics-ring-details')
  details.element.setAttribute('open', '')
  await view.get('button[aria-label="下一分类"]').trigger('click')
  expect(ring.text()).toContain('¥25.00')
  await view.get('button[aria-label="上一分类"]').trigger('click')
  expect(ring.text()).toContain('¥75.00')
  await details.trigger('keydown', { key: 'Escape' })
  vi.spyOn(ring.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 204, 204))
  await ring.trigger('click', { clientX: 40, clientY: 164 })
  expect(ring.text()).toContain('¥75.00')
  expect(view.get('[aria-current="true"].statistics-category-row').attributes('data-category-id')).toBe('food')
  await details.trigger('keydown', { key: 'ArrowRight' })
  expect(details.text()).toContain('未分类 · 3 笔')
  expect(view.get('.ring-actions a').attributes('href')).toBe(view.get('[data-category-id=""]').attributes('href'))
  await view.vm.$router.replace('/statistics?month=2026-09&type=expense')
  await flushPromises()
  expect(view.find('.ring-actions').exists()).toBe(false)
  expect(view.get('.statistics-ring').text()).toContain('¥100.00')
})

it('keeps negative amounts available as rows without painting a misleading pie', async () => {
  vi.mocked(statisticsApi.getCategoryStats).mockReset().mockResolvedValue({ total: 100, items: [
    categories.items[0]!, { ...categories.items[0]!, category_id: 'refund', amount: -25 },
  ] })
  const view = await page()
  expect(view.find('.statistics-ring').exists()).toBe(false)
  expect(view.findAll('.statistics-category-row')).toHaveLength(2)
})

it('keeps retry available but busy during a refresh, rejects repeat activation and restores focus to results', async () => {
  const view = await page()
  const pending = deferred<typeof categories>()
  vi.mocked(statisticsApi.getCategoryStats).mockReturnValueOnce(pending.promise)
  const retry = view.get('[role="alert"] button')
  ;(retry.element as HTMLElement).focus()
  await retry.trigger('click')
  expect(retry.attributes('disabled')).toBeDefined()
  expect(retry.attributes('aria-busy')).toBe('true')
  // A second activation arriving before the browser paints must not start a new refetch.
  retry.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  pending.resolve(categories)
  await flushPromises()
  expect(statisticsApi.getCategoryStats).toHaveBeenCalledTimes(2)
  expect(view.find('[role="alert"]').exists()).toBe(false)
  expect(document.activeElement).toBe(view.get('[aria-label="月度统计结果"]').element)
  expect(view.get('.statistics-category-row').text()).toContain('¥125.00')
})

it('retains the failed retry focus but respects a new focus choice during the next retry', async () => {
  const view = await page()
  vi.mocked(statisticsApi.getCategoryStats).mockRejectedValueOnce(Error('still unavailable'))
  const retry = view.get('[role="alert"] button')
  ;(retry.element as HTMLElement).focus()
  await retry.trigger('click')
  await flushPromises()
  expect(document.activeElement).toBe(retry.element)
  const pending = deferred<typeof categories>()
  vi.mocked(statisticsApi.getCategoryStats).mockReturnValueOnce(pending.promise)
  await retry.trigger('click')
  const other = view.get('[aria-label="上个月"]')
  ;(other.element as HTMLElement).focus()
  pending.resolve(categories)
  await flushPromises()
  expect(document.activeElement).toBe(other.element)
  expect(view.find('[role="alert"]').exists()).toBe(false)
})
