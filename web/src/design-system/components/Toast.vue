<script setup lang="ts">
import { CheckCircle, XCircle, AlertCircle, Info, X } from '@lucide/vue'
import { toast } from '@/composables/useToast'
import { onMounted, onBeforeUnmount } from 'vue'

const { toasts, remove, pause, resume } = toast
function visibilityChanged() {
  for (const item of toasts.value) (document.hidden ? pause : resume)(item.id, 'hidden')
}
function focusLeft(event: FocusEvent, id: number) {
  if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) resume(id, 'focus')
}
onMounted(() => { document.addEventListener('visibilitychange', visibilityChanged); visibilityChanged() })
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibilityChanged)
  for (const item of toasts.value) { resume(item.id, 'pointer'); resume(item.id, 'focus') }
})

const iconMap = {
  success: CheckCircle,
  error: XCircle,
  warning: AlertCircle,
  info: Info
}

const colorMap = {
  success: 'is-success',
  error: 'is-error',
  warning: 'is-warning',
  info: 'is-info'
}
</script>

<template>
  <Teleport to="body">
    <div class="toast-stack">
      <TransitionGroup name="toast">
        <div
          v-for="item in toasts"
          :key="item.id"
          :role="item.type === 'error' ? 'alert' : 'status'"
          :aria-live="item.type === 'error' ? 'assertive' : 'polite'"
          aria-atomic="true"
          class="ledger-toast"
          :class="colorMap[item.type]"
          @pointerenter="pause(item.id, 'pointer')" @pointerleave="resume(item.id, 'pointer')"
          @focusin="pause(item.id, 'focus')" @focusout="focusLeft($event, item.id)"
        >
          <div class="ledger-toast-icon" aria-hidden="true">
            <component :is="iconMap[item.type]" :size="18" />
          </div>
          <span class="ledger-toast-message">{{ item.message }}</span>
          <button
            type="button"
            :aria-label="`关闭提示：${item.message}`"
            class="ledger-toast-close"
            @click="remove(item.id)"
          >
            <X :size="18" aria-hidden="true" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-stack { position: fixed; top: max(16px,env(safe-area-inset-top)); left: 50%; z-index: 100; display: flex; flex-direction: column; gap: 8px; width: min(400px,calc(100vw - 24px)); max-height: calc(100dvh - 32px); overflow-y: auto; overscroll-behavior: contain; transform: translateX(-50%); pointer-events: none; }
.ledger-toast { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 10px 10px 10px 14px; border: 1px solid var(--toast-line); border-radius: var(--ledger-control-radius); background: var(--toast-surface); color: var(--toast-text); box-shadow: var(--ledger-shadow-overlay); font-size: 14px; line-height: 1.6; }
.ledger-toast.is-success { --toast-text: var(--ledger-success-text); --toast-surface: var(--ledger-success-surface); --toast-line: var(--ledger-success-line); }
.ledger-toast.is-error { --toast-text: var(--ledger-error-text); --toast-surface: var(--ledger-error-surface); --toast-line: var(--ledger-error-line); }
.ledger-toast.is-warning { --toast-text: var(--ledger-warning-text); --toast-surface: var(--ledger-warning-surface); --toast-line: var(--ledger-warning-line); }
.ledger-toast.is-info { --toast-text: var(--ledger-info-text); --toast-surface: var(--ledger-info-surface); --toast-line: var(--ledger-info-line); }
.ledger-toast-icon { display: grid; place-items: center; flex: none; width: 28px; height: 28px; color: inherit; }
.ledger-toast-message { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ledger-toast-close { display: grid; place-items: center; flex: none; min-width: var(--ledger-control-height); min-height: var(--ledger-control-height); border: 0; border-radius: var(--ledger-control-radius); background: transparent; color: inherit; pointer-events: auto; transition: background-color var(--ledger-motion-hover) var(--ledger-ease-standard); }
.ledger-toast-close:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: -3px; }
.ledger-toast-close:active { background: var(--ledger-action-subtle); }
@media (hover:hover) and (pointer:fine) {
  .ledger-toast-close:hover { background: var(--ledger-action-subtle); }
}
.toast-enter-active {
  animation: toast-in var(--ledger-motion-overlay-enter) var(--ledger-ease-emphasized);
}
.ledger-toast { pointer-events: auto; }
.toast-move { transition: transform var(--ledger-motion-layout) var(--ledger-ease-emphasized); }
.toast-leave-active {
  animation: toast-out var(--ledger-motion-overlay-exit) var(--ledger-ease-standard);
}
@keyframes toast-in {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes toast-out {
  from {
    opacity: 1;
    transform: translateY(0);
  }
  to {
    opacity: 0;
    transform: translateY(-4px);
  }
}
@media (max-width: 767px) {
  .toast-stack { top: auto; bottom: calc(96px + env(safe-area-inset-bottom)); max-height: min(40dvh, calc(100dvh - 240px)); overflow-y: auto; overscroll-behavior: contain; }
}
@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,.toast-leave-active { animation: none; }
  .toast-move { transition: none; }
  .ledger-toast-close { transition: none; }
}
</style>

<style>
@media (max-width: 767px) {
  body:has(.finance-layer:not(.is-sheet)) > .toast-stack {
    bottom: max(10px, env(safe-area-inset-bottom));
  }
}
</style>
