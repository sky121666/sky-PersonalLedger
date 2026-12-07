import { nextTick, onBeforeUnmount, onMounted, watch, type Ref, type WatchSource } from 'vue'
import { motionTiming } from './motionTiming'

/** Visual continuity only; selection, navigation and focus stay with the owner. */
export function useSelectionIndicator(
  root: Ref<HTMLElement | null>, marker: Ref<HTMLElement | null>,
  value: WatchSource<unknown>, selector: string,
) {
  let animation: Animation | undefined
  let observer: ResizeObserver | undefined
  let resizeFrame: number | null = null
  let media: MediaQueryList | undefined
  let mounted = false
  function schedulePosition() {
    if (typeof requestAnimationFrame === 'undefined') { position(); return }
    if (resizeFrame !== null) return
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null
      position()
    })
  }
  function position(animate = false) {
    if (!mounted || !root.value || !marker.value) return
    const container = root.value, indicator = marker.value
    const selected = container.querySelector<HTMLElement>(selector)
    if (!selected || !selected.getClientRects().length) {
      animation?.cancel()
      indicator.hidden = true
      delete container.dataset.selectionMotion
      return
    }
    const previous = indicator.getBoundingClientRect()
    const bounds = container.getBoundingClientRect()
    const scale = container.offsetWidth ? bounds.width / container.offsetWidth : 1
    const transform = `translate(${selected.offsetLeft}px, ${selected.offsetTop}px)`
    animation?.cancel()
    indicator.hidden = false
    indicator.style.width = `${selected.offsetWidth}px`
    indicator.style.height = `${selected.offsetHeight}px`
    indicator.style.transform = transform
    container.dataset.selectionMotion = 'ready'
    if (animate && previous.width && selected.offsetWidth && selected.offsetHeight && scale && indicator.animate && !media?.matches) {
      animation = indicator.animate([
        { transform: `translate(${(previous.left - bounds.left) / scale - container.clientLeft + container.scrollLeft}px, ${(previous.top - bounds.top) / scale - container.clientTop + container.scrollTop}px) scale(${previous.width / scale / selected.offsetWidth}, ${previous.height / scale / selected.offsetHeight})` },
        { transform },
      ], motionTiming(container, '--ledger-motion-selection'))
    }
  }
  function motionChanged() { if (media?.matches) animation?.finish() }
  function observe() {
    if (!mounted) return
    observer?.disconnect()
    animation?.cancel()
    position()
    if (root.value) observer?.observe(root.value)
  }
  watch(value, () => nextTick(() => position(true)), { deep: true })
  watch(root, observe, { flush: 'post' })
  onMounted(() => {
    mounted = true
    media = matchMedia('(prefers-reduced-motion: reduce)')
    media.addEventListener('change', motionChanged)
    observer = new ResizeObserver(() => schedulePosition())
    observe()
  })
  onBeforeUnmount(() => {
    mounted = false
    if (resizeFrame !== null) cancelAnimationFrame(resizeFrame)
    resizeFrame = null
    observer?.disconnect()
    animation?.cancel()
    media?.removeEventListener('change', motionChanged)
  })
}
