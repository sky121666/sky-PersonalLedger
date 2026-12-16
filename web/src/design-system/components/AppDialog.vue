<script lang="ts">
// Restore the original #app inert state only after the last dialog closes, regardless of unmount order.
let openDialogCount = 0
let savedAppInert: { app: HTMLElement; inert: boolean } | null = null
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, useId, watch } from 'vue'
import UModal from '@nuxt/ui/components/Modal.vue'
import UButton from '@nuxt/ui/components/Button.vue'
import { uiFinanceIconButton } from '@/design-system/uiClasses'
import { setContinuityName } from '@/design-system/continuity'
const props = defineProps<{
  title: string
  closeLabel?: string
  initialFocus?: string
  busy?: boolean
  continuityName?: string
  returnFocus?: HTMLElement | null
  fallbackFocus?: HTMLElement | null
  sheet?: boolean
  mobileFullscreen?: boolean
}>()
const emit = defineEmits<{ close: []; escape: [event: KeyboardEvent] }>()
const titleId = useId()
const continuityClass = computed(() => props.continuityName
  ? `ledger-continuity-target-${props.continuityName.replace(/[^a-zA-Z0-9_-]/g, '-')}`
  : '')
const modalUI = computed(() => ({
  overlay: ['finance-layer', props.sheet ? 'is-sheet' : '', props.mobileFullscreen ? 'is-fullscreen-mobile' : ''],
  content: ['finance-dialog-panel max-w-none ring-0 divide-y-0', continuityClass.value].filter(Boolean).join(' '),
  header: 'finance-dialog-head',
  wrapper: 'min-w-0',
  body: 'finance-dialog-body',
  footer: 'finance-action-footer finance-dialog-footer',
}))
const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null

function close() { if (!props.busy) emit('close') }
function escape(event: KeyboardEvent) {
  if (event.isComposing || event.target instanceof Element && event.target.closest('[data-dialog-escape-scope]')) {
    event.preventDefault()
    return
  }
  emit('escape', event)
  if (props.busy) event.preventDefault()
}
// Opt in from the body so unrelated sheets keep their existing layout.
function fitVisualViewport(dialog: HTMLElement) {
  const viewport = window.visualViewport
  const layer = dialog.closest<HTMLElement>('.finance-layer')
  if (!viewport || !layer || !dialog.querySelector('[data-fit-visual-viewport]')) return
  const sync = () => {
    // Preserve native panning at pinch zoom.
    const fit = viewport.scale === 1 && viewport.height > 0
      && (viewport.height < 480 || viewport.height < window.innerHeight - 1)
    layer.classList.toggle('fits-viewport', fit)
    if (!fit) return
    layer.style.setProperty('--dialog-top', Math.max(0, viewport.offsetTop) + 'px')
    layer.style.setProperty('--dialog-bottom', Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px')
    layer.classList.toggle('is-short', viewport.height < 480)
    layer.classList.toggle('is-compact', viewport.height < 260)
    const active = document.activeElement
    if (active instanceof HTMLElement && dialog.contains(active) && active.matches('input, textarea, select')) {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    }
  }
  sync()
  viewport.addEventListener('resize', sync)
  viewport.addEventListener('scroll', sync)
  return () => {
    viewport.removeEventListener('resize', sync)
    viewport.removeEventListener('scroll', sync)
  }
}
let stopViewport: (() => void) | undefined
function focusOnOpen(event: Event) {
  event.preventDefault()
  const dialog = event.target as HTMLElement
  stopViewport?.()
  stopViewport = fitVisualViewport(dialog)
  const initial = props.initialFocus ? dialog.querySelector<HTMLElement>(props.initialFocus) : null
  const heading = dialog.querySelector<HTMLElement>('.finance-dialog-head h2')
  if (heading) heading.tabIndex = -1
  ;(initial ?? heading)?.focus({ preventScroll: !initial || !stopViewport })
}
function focusOnClose(event: Event) {
  event.preventDefault()
  void nextTick(() => {
    const panels = document.querySelectorAll<HTMLElement>('.finance-dialog-panel')
    const top = panels[panels.length - 1]
    const target = [props.returnFocus, props.fallbackFocus, previous].find(element =>
      element?.isConnected && (!top || top.contains(element)) && !element.matches(':disabled, [aria-disabled="true"]') && element.getClientRects().length > 0)
    if (!target && top?.contains(document.activeElement)) return
    const destination = target ?? top?.querySelector<HTMLElement>('.finance-dialog-head h2')
    destination?.focus({ preventScroll: true })
  })
}
const content = computed(() => ({
  'aria-labelledby': titleId,
  'aria-modal': true,
  'aria-busy': props.busy,
  onOpenAutoFocus: focusOnOpen,
  onCloseAutoFocus: focusOnClose,
  onEscapeKeyDown: escape,
  onInteractOutside: (event: Event) => { if (props.busy) event.preventDefault() },
}))

let acquiredInert = false
let unmounted = false
function acquireInert() {
  if (acquiredInert || unmounted) return
  const app = document.getElementById('app')
  if (!app) return
  const panels = document.querySelectorAll<HTMLElement>('.finance-dialog-panel')
  const panel = panels[panels.length - 1]
  if (panel && app.contains(panel)) return
  if (openDialogCount === 0) {
    savedAppInert = { app, inert: app.inert }
    app.inert = true
  }
  openDialogCount += 1
  acquiredInert = true
}
function releaseInert() {
  if (!acquiredInert) return
  acquiredInert = false
  openDialogCount = Math.max(0, openDialogCount - 1)
  if (openDialogCount === 0 && savedAppInert) {
    savedAppInert.app.inert = savedAppInert.inert
    savedAppInert = null
  }
}

function applyContinuityName() {
  if (!continuityClass.value) return
  const panels = document.querySelectorAll<HTMLElement>(`.${continuityClass.value}`)
  const panel = panels[panels.length - 1]
  if (panel) setContinuityName(panel, props.continuityName)
}
onMounted(() => { acquireInert(); applyContinuityName(); void nextTick(() => { acquireInert(); applyContinuityName() }) })
onBeforeUnmount(() => { unmounted = true; stopViewport?.(); releaseInert() })
watch(() => props.continuityName, () => {
  void nextTick(applyContinuityName)
}, { flush: 'post' })
</script>

<template>
  <UModal
    :open="true" :title="title" :close="false" :transition="false" scrollable
    :ui="modalUI"
    :content="content"
    @update:open="!$event && close()"
  >
    <template #title>
      <span v-if="sheet" class="finance-sheet-handle" aria-hidden="true"></span>
      <span :id="titleId">{{ title }}</span>
    </template>
    <template #actions>
      <UButton type="button" variant="ghost" color="neutral" :disabled="busy" :aria-label="closeLabel || `关闭${title}`" :class="uiFinanceIconButton" icon="i-lucide-x" :ui="{ leadingIcon: 'size-[19px]' }" @click="close" />
    </template>
    <template #body><slot /></template>
    <template v-if="$slots.footer" #footer><slot name="footer" /></template>
  </UModal>
</template>

<style>
.finance-dialog-panel .finance-sheet-handle { position: absolute; top: 0; left: calc(50% - 17.5px); }
.finance-layer[data-state="open"] { animation: finance-dialog-fade-in var(--ledger-motion-overlay-enter) var(--ledger-ease-standard); }
.finance-layer[data-state="open"] > .finance-dialog-panel { animation: finance-dialog-panel-in var(--ledger-motion-overlay-enter) var(--ledger-ease-emphasized); }
.finance-layer.is-sheet.fits-viewport {
  padding-block: calc(var(--dialog-top) + 8px) var(--dialog-bottom);
}
.finance-layer.is-sheet.fits-viewport > .finance-dialog-panel { max-height: 100%; }
.fits-viewport .finance-dialog-body { scroll-padding-block: 10px; }
.fits-viewport.is-short .finance-dialog-head { padding-block: 8px; }
.fits-viewport.is-short .finance-dialog-footer { gap: 6px; padding-block: 8px max(8px, env(safe-area-inset-bottom)); }
.fits-viewport.is-short .finance-dialog-footer > [role="alert"] { max-height: 3lh; overflow-y: auto; }
.fits-viewport.is-compact > .finance-dialog-panel { overflow-y: auto; overscroll-behavior: contain; }
.fits-viewport.is-compact .finance-dialog-body { flex: none; overflow: visible; }
@keyframes finance-dialog-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes finance-dialog-panel-in {
  from { transform: translateY(6px) scale(.97); }
  to { transform: none; }
}
@media (max-width: 767px) {
  .finance-layer.is-sheet[data-state="open"] > .finance-dialog-panel { animation-name: finance-dialog-sheet-in; }
}
@keyframes finance-dialog-sheet-in {
  from { transform: translateY(20px); }
  to { transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .finance-layer[data-state="open"], .finance-layer[data-state="open"] > .finance-dialog-panel { animation: none; }
}
</style>
