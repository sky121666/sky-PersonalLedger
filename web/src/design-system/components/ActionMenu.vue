<script setup lang="ts">
import { uiFinanceIconButton } from '@/design-system/uiClasses'
import { nextTick, onBeforeUnmount, ref, useId, watch, type Component } from 'vue'
import { MoreHorizontal } from '@lucide/vue'
import { useOverlayViewportBottom } from '@/design-system/overlayViewport'
const props = defineProps<{ label: string; compact?: boolean; actions: { id: string; label: string; icon?: Component; danger?: boolean }[] }>()
const emit = defineEmits<{ action: [id: string] }>()
const trigger = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const portal = ref<string | HTMLElement>('body')
const open = ref(false)
const id = useId()
const placement = ref({ left: '0px', top: '0px' })
const upward = ref(false)
const readBottomInset = useOverlayViewportBottom()

function close(restore = false) {
  open.value = false
  if (restore) trigger.value?.focus({ preventScroll: true })
}
function setInteractive(element: Element, active: boolean) {
  element.toggleAttribute('inert', !active)
  if (active) element.removeAttribute('aria-hidden')
  else element.setAttribute('aria-hidden', 'true')
}
function position() {
  if (!trigger.value || !panel.value) return
  const bounds = trigger.value.getBoundingClientRect()
  const bottom = innerHeight - Math.max(12, readBottomInset())
  if (bounds.bottom < 0 || bounds.top > bottom) { close(); return }
  upward.value = bounds.bottom + 6 + panel.value.offsetHeight > bottom
  placement.value = {
    left: `${Math.max(8, Math.min(innerWidth - panel.value.offsetWidth - 8, bounds.right - panel.value.offsetWidth))}px`,
    top: `${Math.max(8, upward.value ? bounds.top - panel.value.offsetHeight - 6 : bounds.bottom + 6)}px`,
  }
}
async function toggle() {
  if (open.value) return close(true)
  portal.value = trigger.value?.closest<HTMLElement>('.finance-dialog-panel') ?? 'body'
  open.value = true
  await nextTick()
  position()
  panel.value?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
}
function outside(event: MouseEvent) {
  if (event.target instanceof Node && !panel.value?.contains(event.target) && !trigger.value?.contains(event.target)) close()
}
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation() }
    close(true)
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const buttons = [...(panel.value?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
    (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
  buttons[next]?.focus()
}
function listeners(add: boolean) {
  if (add) {
    document.addEventListener('click', outside)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
  } else {
    document.removeEventListener('click', outside)
    window.removeEventListener('resize', position)
    window.removeEventListener('scroll', position, true)
  }
}
watch(open, listeners)
onBeforeUnmount(() => listeners(false))
</script>

<template>
  <button ref="trigger" type="button" :class="uiFinanceIconButton" :aria-label="label" aria-haspopup="menu" :aria-expanded="open"
    :aria-controls="open ? id : undefined" @click="toggle"><MoreHorizontal :size="19" /></button>
  <Teleport :to="portal">
    <Transition name="finance-menu" @before-leave="setInteractive($event, false)" @before-enter="setInteractive($event, true)" @leave-cancelled="setInteractive($event, true)">
      <div v-if="open" :id="id" ref="panel" role="menu" :aria-label="label" class="finance-popover"
        :class="{ 'opens-up': upward, 'is-compact': compact }" :style="placement" @keydown="keyboard" @click.stop>
        <button v-for="action in props.actions" :key="action.id" type="button" role="menuitem" :class="{ 'is-danger': action.danger }"
          @click="close(true); emit('action', action.id)"><component :is="action.icon" v-if="action.icon" :size="16" aria-hidden="true" />{{ action.label }}</button>
      </div>
    </Transition>
  </Teleport>
</template>
