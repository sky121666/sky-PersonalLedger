// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { transactionDrilldown } from '@/modules/transactions'
import { statisticsDayDrilldown } from './dayDrilldown'
import { provideStatisticsReadingPosition, useStatisticsReadingPosition } from './index'

const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

it('restores the reading row on return when Query already has the selected month cached', async () => {
  const reader = defineComponent({
    setup() {
      useStatisticsReadingPosition(ref('2026-11:expense'), ref('2026-11:expense'), ref(false), ref(false))
      return () => h('a', { href: '#', class: 'statistics-category-row', 'data-category-id': 'food' }, '餐饮')
    },
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/statistics', component: reader },
    { path: '/transactions', component: { template: '<div>明细</div>' } },
  ] })
  await router.push({ path: '/statistics', query: { month: '2026-11', type: 'expense' }, state: { position: 1 } })
  const wrapper = mount(defineComponent({
    setup() {
      provideStatisticsReadingPosition()
      return () => h('main', { class: 'workspace-content' }, h(RouterView))
    },
  }), { attachTo: document.body, global: { plugins: [router] } })
  disposals.push(() => wrapper.unmount())
  const content = document.querySelector<HTMLElement>('.workspace-content')!
  Object.defineProperty(content, 'clientHeight', { configurable: true, value: 900 })
  vi.spyOn(content, 'scrollTo').mockImplementation(options => { content.scrollTop = (options as ScrollToOptions).top ?? 0 })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.classList.contains('statistics-category-row') ? 1000 - content.scrollTop : 0, 100, 40)
  })
  await flushPromises()
  content.scrollTop = 600
  await router.push(transactionDrilldown({ source: 'statistics', month: '2026-11', type: 'expense', categoryId: 'food' }))
  content.scrollTop = 0
  router.back()
  await flushPromises()
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await flushPromises()
  expect(content.scrollTop).toBe(600)
  expect(document.activeElement?.getAttribute('data-category-id')).toBe('food')
})

it.each(['pointer', 'tab', 'focus', 'wheel', 'retry', 'outside-pointer', 'outside-focus'] as const)('respects %s intent while a returning query is still loading', async intent => {
  const loading = ref(false)
  const reader = defineComponent({
    setup() {
      useStatisticsReadingPosition(ref('2026-09:income'), ref('2026-09:income'), loading, ref(false))
      return () => h('div', [
        h('button', { id: 'new-choice' }, '另一个操作'),
        h('button', { 'data-statistics-retry': '' }, '重新加载统计'),
        h('a', { href: '#', class: 'statistics-category-row', 'data-category-id': 'food' }, '餐饮'),
      ])
    },
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/statistics', component: reader },
    { path: '/transactions', component: { template: '<div>明细</div>' } },
  ] })
  await router.push({ path: '/statistics', query: { month: '2026-09', type: 'income' }, state: { position: 1 } })
  const wrapper = mount(defineComponent({ setup() {
    provideStatisticsReadingPosition()
    return () => h('div', [
      h('header', [h('button', { id: 'navigation-choice' }, '打开更多导航')]),
      h('main', { class: 'workspace-content' }, h(RouterView)),
    ])
  } }), { attachTo: document.body, global: { plugins: [router] } })
  disposals.push(() => wrapper.unmount())
  const content = document.querySelector<HTMLElement>('.workspace-content')!
  Object.defineProperty(content, 'clientHeight', { configurable: true, value: 900 })
  vi.spyOn(content, 'scrollTo').mockImplementation(options => { content.scrollTop = (options as ScrollToOptions).top ?? 0 })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.classList.contains('statistics-category-row') ? 1000 - content.scrollTop : 0, 100, 40)
  })
  await flushPromises()
  content.scrollTop = 600
  await router.push(transactionDrilldown({ source: 'statistics', month: '2026-09', type: 'income', categoryId: 'food' }))
  loading.value = true
  content.scrollTop = 0
  router.back()
  await flushPromises()
  const choice = wrapper.get(intent.startsWith('outside-') ? '#navigation-choice' : intent === 'retry' ? '[data-statistics-retry]' : '#new-choice')
  if (intent === 'wheel') content.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 180 }))
  else if (intent === 'tab') await choice.trigger('keydown', { key: 'Tab' })
  else if (intent !== 'focus' && intent !== 'outside-focus') await choice.trigger('pointerdown')
  if (intent !== 'outside-pointer') (choice.element as HTMLElement).focus()
  loading.value = false
  await flushPromises()
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await flushPromises()
  if (intent === 'retry') {
    expect(content.scrollTop).toBe(600)
    expect(document.activeElement?.getAttribute('data-category-id')).toBe('food')
  } else {
    expect(content.scrollTop).toBe(0)
    if (intent === 'outside-pointer') expect(document.activeElement?.getAttribute('data-category-id')).not.toBe('food')
    else expect(document.activeElement).toBe(choice.element)
  }
})

it('restores focus to the drilled day link when returning from the day detail', async () => {
  const reader = defineComponent({
    setup() {
      useStatisticsReadingPosition(ref('2026-11:expense'), ref('2026-11:expense'), ref(false), ref(false))
      return () => h('a', { href: '#', class: 'statistics-sparse-link', 'data-drilldown-day': '2026-11-05' }, '当日明细')
    },
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/statistics', component: reader },
    { path: '/transactions', component: { template: '<div>明细</div>' } },
  ] })
  await router.push({ path: '/statistics', query: { month: '2026-11', type: 'expense' }, state: { position: 1 } })
  const wrapper = mount(defineComponent({
    setup() {
      provideStatisticsReadingPosition()
      return () => h('main', { class: 'workspace-content' }, h(RouterView))
    },
  }), { attachTo: document.body, global: { plugins: [router] } })
  disposals.push(() => wrapper.unmount())
  const content = document.querySelector<HTMLElement>('.workspace-content')!
  Object.defineProperty(content, 'clientHeight', { configurable: true, value: 900 })
  vi.spyOn(content, 'scrollTo').mockImplementation(options => { content.scrollTop = (options as ScrollToOptions).top ?? 0 })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.classList.contains('statistics-sparse-link') ? 1000 - content.scrollTop : 0, 100, 40)
  })
  await flushPromises()
  content.scrollTop = 600
  await router.push(statisticsDayDrilldown('2026-11', '2026-11-05'))
  content.scrollTop = 0
  router.back()
  await flushPromises()
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await flushPromises()
  expect(content.scrollTop).toBe(600)
  expect(document.activeElement?.getAttribute('data-drilldown-day')).toBe('2026-11-05')
})
