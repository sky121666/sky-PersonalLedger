import { inject, nextTick, onBeforeUnmount, onMounted, provide, shallowRef, watch, type InjectionKey, type Ref, type ShallowRef } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'
import { formatLocalMonth } from '@/utils/localDate'

interface ReadingPosition {
  query: string
  top: number
  categoryId: string
  day: string
  offset: number
  historyEntry: number | null
  returning: boolean
}

const readingPositionKey: InjectionKey<ShallowRef<ReadingPosition | null>> = Symbol('statistics-reading-position')

function validMonth(value: unknown): value is string {
  return typeof value === 'string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

function statisticsQuery(route: RouteLocationNormalized) {
  const month = validMonth(route.query.month) ? route.query.month : formatLocalMonth()
  return `${month}:${route.query.type === 'income' ? 'income' : 'expense'}`
}

function originQuery(route: RouteLocationNormalized) {
  const { from, from_month: month, from_type: type } = route.query
  return from === 'statistics' && validMonth(month) && (type === 'income' || type === 'expense')
    ? `${month}:${type}` : ''
}

function dayQuery(route: RouteLocationNormalized) {
  const day = route.query.from_day
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : ''
}

// One navigation bookmark per mounted workspace, never persisted or shared
// across users. It contains no balances or cached statistics.
export function provideStatisticsReadingPosition() {
  const position = shallowRef<ReadingPosition | null>(null)
  provide(readingPositionKey, position)
  const router = useRouter()
  const removeGuard = router.afterEach((to, from, failure) => {
    const saved = position.value
    if (failure || !saved) return
    if (to.path === '/transactions' && originQuery(to) === saved.query) return
    const history = router.options.history.state
    const returning = history.statisticsReturn === true
      || saved.historyEntry !== null && history.position === saved.historyEntry
    if (returning && from.path === '/transactions' && originQuery(from) === saved.query
      && to.path === '/statistics' && statisticsQuery(to) === saved.query) {
      position.value = { ...saved, returning: true }
    } else position.value = null
  })
  onBeforeUnmount(removeGuard)
  return () => { position.value = null }
}

export function useStatisticsReadingPosition(query: Ref<string>, dataQuery: Ref<string>, loading: Ref<boolean>, failed: Ref<boolean>) {
  const position = inject(readingPositionKey)!
  const route = useRoute()
  const router = useRouter()
  // A pop navigation updates history before leave guards run. Keep the last
  // confirmed statistics entry instead of reading the destination during leave.
  let currentEntry = router.options.history.state.position
  watch(() => route.fullPath, () => {
    if (route.path === '/statistics') currentEntry = router.options.history.state.position
  }, { flush: 'post' })
  const pending = position.value?.returning && position.value.query === query.value ? position.value : null
  let disposed = false
  let frame = 0
  let scrollContainer: HTMLElement | null = null

  function container() {
    return document.querySelector<HTMLElement>('.workspace-content')
  }

  function categoryRow(element: HTMLElement, id: string) {
    return [...element.querySelectorAll<HTMLAnchorElement>('.statistics-category-row')]
      .find(row => row.dataset.categoryId === id)
  }

  function dayTarget(element: HTMLElement, day: string) {
    return [...element.querySelectorAll<HTMLElement>('[data-drilldown-day]')]
      .find(link => link.dataset.drilldownDay === day) ?? null
  }

  function cancelRestore() {
    if (pending && position.value === pending) position.value = null
    cancelAnimationFrame(frame)
  }

  function onScrollKey(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null
    if (event.defaultPrevented || event.key === ' ' && target?.closest('button, summary, [role="button"]')) return
    if (target?.closest('input, textarea, select, [contenteditable="true"], [role="combobox"]')) return
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) cancelRestore()
  }

  function onPointerChoice(event: PointerEvent) {
    const target = event.target as HTMLElement | null
    // Retrying continues the return task; any other pointer choice supersedes it.
    if (!target?.closest('[data-statistics-retry]')) cancelRestore()
  }

  function onFocusChoice(event: FocusEvent) {
    const target = event.target as HTMLElement | null
    // Retry itself and its programmatic summary fallback continue this task.
    // Other focus destinations (including keyboard/assistive navigation) supersede it.
    if (!target?.closest('[data-statistics-retry]') && !target?.matches('.statistics-summary')) cancelRestore()
  }

  onBeforeRouteLeave(to => {
    const element = container()
    if (element && to.path === '/transactions' && originQuery(to) === query.value) {
      const categoryId = typeof to.query.category_id === 'string' ? to.query.category_id : ''
      const day = dayQuery(to)
      const row = day ? dayTarget(element, day) : categoryRow(element, categoryId)
      position.value = {
        query: query.value, top: element.scrollTop, categoryId, day,
        offset: row ? row.getBoundingClientRect().top - element.getBoundingClientRect().top : 0,
        historyEntry: typeof currentEntry === 'number' ? currentEntry : null,
        returning: false,
      }
    } else position.value = null
  })

  watch([query, dataQuery, loading, failed], async () => {
    if (!pending || position.value !== pending) return
    if (query.value !== pending.query) return cancelRestore()
    if (loading.value || failed.value || dataQuery.value !== pending.query) return
    await nextTick()
    if (disposed || position.value !== pending) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (disposed || position.value !== pending || route.path !== '/statistics'
        || query.value !== pending.query || loading.value || failed.value) return
      const element = container()
      if (!element) return
      const row = pending.day ? dayTarget(element, pending.day) : categoryRow(element, pending.categoryId)
      const offset = Math.max(0, Math.min(pending.offset, element.clientHeight - 120))
      const top = row ? element.scrollTop + row.getBoundingClientRect().top - element.getBoundingClientRect().top - offset : pending.top
      position.value = null
      element.scrollTo({ top: Math.max(0, top), left: 0, behavior: 'instant' })
      row?.focus({ preventScroll: true })
    })
  }, { flush: 'post', immediate: true })

  onMounted(() => {
    scrollContainer = container()
    scrollContainer?.addEventListener('wheel', cancelRestore, { passive: true })
    scrollContainer?.addEventListener('touchmove', cancelRestore, { passive: true })
    scrollContainer?.addEventListener('keydown', onScrollKey)
    // Navigation and overlays live outside the scrolling content. Choosing
    // them also supersedes the pending bookmark; do not steal their focus.
    document.addEventListener('pointerdown', onPointerChoice)
    document.addEventListener('focusin', onFocusChoice)
  })
  onBeforeUnmount(() => {
    disposed = true
    cancelAnimationFrame(frame)
    scrollContainer?.removeEventListener('wheel', cancelRestore)
    scrollContainer?.removeEventListener('touchmove', cancelRestore)
    scrollContainer?.removeEventListener('keydown', onScrollKey)
    document.removeEventListener('pointerdown', onPointerChoice)
    document.removeEventListener('focusin', onFocusChoice)
  })
}
