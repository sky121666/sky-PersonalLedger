<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'

const props = withDefaults(defineProps<{
  name: string
  typeLabel: string
  icon: string
  color?: string
  balance: string
  balanceLabel?: string
  bankCard?: boolean
  interactive?: boolean
  compact?: boolean
}>(), { balanceLabel: '当前余额', bankCard: false, interactive: true })

const stage = ref<HTMLElement | null>(null)
const face = ref<HTMLElement | null>(null)
let hoverMedia: MediaQueryList | undefined
let frame = 0
let pointer = { x: 0, y: 0 }

function resetTilt() {
  cancelAnimationFrame(frame)
  frame = 0
  if (!face.value) return
  face.value.style.removeProperty('transform')
  face.value.style.removeProperty('--light-x')
  face.value.style.removeProperty('--light-y')
  face.value.removeAttribute('data-tilting')
}

function move(event: PointerEvent) {
  if (!props.interactive || event.pointerType !== 'mouse' || !hoverMedia?.matches ||
      (event.target instanceof Element && event.target.closest('button, a, [aria-expanded="true"]'))) {
    resetTilt()
    return
  }
  pointer = { x: event.clientX, y: event.clientY }
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    if (!stage.value || !face.value) return
    // Measure the stationary stage, not the rotating surface, to avoid feedback jitter.
    const box = stage.value.getBoundingClientRect()
    const x = Math.max(0, Math.min(1, (pointer.x - box.left) / box.width))
    const y = Math.max(0, Math.min(1, (pointer.y - box.top) / box.height))
    face.value.style.transform = `rotateX(${(0.5 - y) * 4}deg) rotateY(${(x - 0.5) * 6}deg)`
    face.value.style.setProperty('--light-x', `${x * 100}%`)
    face.value.style.setProperty('--light-y', `${y * 100}%`)
    face.value.setAttribute('data-tilting', '')
  })
}

watch(() => [props.name, props.balance, props.color], resetTilt)
onMounted(() => {
  hoverMedia = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
  hoverMedia.addEventListener('change', resetTilt)
  window.addEventListener('blur', resetTilt)
  document.addEventListener('visibilitychange', resetTilt)
})
onBeforeUnmount(() => {
  resetTilt()
  hoverMedia?.removeEventListener('change', resetTilt)
  window.removeEventListener('blur', resetTilt)
  document.removeEventListener('visibilitychange', resetTilt)
})
</script>

<template>
  <article class="account-card card-premium" :class="{ 'is-compact': compact }" :style="{ '--account-accent': color || 'var(--ledger-action)' }">
    <div ref="stage" class="account-card-stage" @pointermove="move" @pointerleave="resetTilt" @pointercancel="resetTilt" @focusin="resetTilt" @pointerdown="resetTilt">
      <div ref="face" class="account-card-face">
        <div class="account-card-head" :class="{ 'has-actions': $slots.actions }">
          <span class="account-card-icon" aria-hidden="true"><DynamicIcon :icon="icon" :size="20" /></span>
          <div class="account-card-identity">
            <slot name="identity"><h3 class="account-card-name">{{ name }}</h3></slot>
            <p class="account-card-type">{{ typeLabel }}</p>
          </div>
        </div>
        <div class="account-card-detail" aria-hidden="true">
          <template v-if="bankCard">
            <span class="account-card-chip">
              <svg viewBox="0 0 48 36" fill="none"><path d="M16 0v10l-6 5v6l6 5v10M32 0v10l6 5v6l-6 5v10M0 10h16M32 10h16M0 26h16M32 26h16M0 18h10M38 18h10M16 10h16v16H16z" /></svg>
            </span>
            <svg class="account-card-contactless" width="20" height="25" viewBox="0 0 20 25" fill="none"><path d="M4 10c1 1.5 1 3.5 0 5m4-9c3 4 3 9 0 13m4-17c5 6 5 15 0 21" /></svg>
          </template>
          <span v-else class="account-card-engraving"><DynamicIcon :icon="icon" :size="30" /></span>
        </div>
        <div class="account-card-bottom">
          <div class="account-card-balance">
            <p class="account-card-label">{{ balanceLabel }}</p>
            <p class="account-card-amount"><span class="account-card-currency">¥</span><span>{{ balance }}</span></p>
          </div>
          <div v-if="$slots['balance-action']" class="account-card-balance-action"><slot name="balance-action" /></div>
        </div>
        <div class="account-card-light" aria-hidden="true" />
      </div>
      <div v-if="$slots.actions" class="account-card-actions"><slot name="actions" /></div>
    </div>
    <div v-if="$slots.footer" class="account-card-footer"><slot name="footer" /></div>
  </article>
</template>

<style scoped>
.account-card { min-width: 0; color: var(--ledger-text); }
.account-card-stage { position: relative; min-width: 0; perspective: 1000px; container-type: inline-size; }
.account-card-face {
  position: relative; isolation: isolate; display: flex; flex-direction: column; gap: 12px;
  width: 100%; min-width: 0; min-height: max(200px, calc(100cqi / 1.586)); padding: 22px; overflow: hidden; border-radius: 18px; color: var(--ledger-text);
  background: linear-gradient(125deg, var(--ledger-surface-raised), var(--ledger-surface) 62%, var(--ledger-surface-subtle));
  box-shadow: inset 0 1px 0 var(--ledger-highlight), inset 0 0 0 1px var(--ledger-line), var(--ledger-shadow-card);
  transition: transform var(--ledger-motion-layout) var(--ledger-ease-emphasized);
}
.account-card-face::before {
  content: ''; position: absolute; z-index: -1; inset: 0; pointer-events: none;
  background: linear-gradient(115deg, transparent 12%, color-mix(in srgb, var(--ledger-highlight) 12%, transparent) 34%, transparent 58%);
}
.account-card-head { display: flex; align-items: center; gap: 10px; }
.account-card-head.has-actions { padding-right: 30px; }
.account-card-icon { position: relative; display: grid; place-items: center; flex: none; width: 28px; height: 32px; color: var(--ledger-text-secondary); }
/* Saved colors identify the account locally; the card material belongs to the theme. */
.account-card-icon::after { content: ''; position: absolute; bottom: -2px; left: 6px; right: 6px; height: 3px; border-radius: 2px; background: var(--account-accent); }
.account-card-identity { flex: 1; min-width: 0; }
.account-card-name { margin: 0; font-size: 15px; line-height: 1.4; font-weight: 600; overflow-wrap: anywhere; }
.account-card-type { margin-top: 3px; color: var(--ledger-text-secondary); font-size: 11px; line-height: 1.5; }
.account-card-actions { position: absolute; z-index: 2; top: 12px; right: 10px; }
.account-card-actions :deep(button) { color: var(--ledger-text-secondary); background: transparent; }
.account-card-actions :deep(button[aria-expanded="true"]) { color: var(--ledger-selection-text); background: var(--ledger-selection); }
.account-card-actions :deep(button:focus-visible) { outline-color: var(--ledger-focus-ring); outline-offset: -4px; }
.account-card-detail { flex: 1; display: flex; align-items: center; gap: 12px; min-height: 28px; }
.account-card-chip { display: block; width: 42px; height: 31px; flex: none; border-radius: 7px; overflow: hidden; background: linear-gradient(135deg,var(--ledger-surface-raised),var(--ledger-surface-subtle) 38%,var(--ledger-surface-raised) 60%,var(--ledger-surface-subtle)); box-shadow: inset 0 1px 0 var(--ledger-highlight),inset 0 0 0 1px var(--ledger-control-line); }
.account-card-chip svg { width: 100%; height: 100%; stroke: var(--ledger-text-secondary); stroke-width: .65; }
.account-card-contactless { stroke: var(--ledger-text-secondary); stroke-width: 1.4; stroke-linecap: round; }
.account-card-engraving { color: var(--ledger-text-secondary); }
.account-card-label { color: var(--ledger-text-secondary); font-size: 11px; line-height: 1.5; }
.account-card-bottom { display:flex; align-items:flex-end; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-top:auto; }
.account-card-balance { min-width:0; }
.account-card-balance-action { flex:none; margin-left:auto; }
.account-card-balance-action :deep(a) { display:inline-flex; align-items:center; justify-content:center; gap:3px; min-height:44px; padding:0 9px; border:1px solid var(--ledger-control-line); border-radius:11px; color:var(--ledger-link); background:var(--ledger-surface-raised); font-size:12px; font-weight:500; white-space:nowrap; }
.account-card-balance-action :deep(a:active) { background:var(--ledger-action-subtle); }
.account-card-balance-action :deep(a:focus-visible) { outline:2px solid var(--ledger-focus-ring); outline-offset:2px; }
.account-card-amount { display: flex; align-items: baseline; gap: 6px; margin-top: 4px; font-size: 28px; font-weight: 550; line-height: 1.25; letter-spacing: .01em; font-variant-numeric: tabular-nums; }
.account-card-currency { flex: none; font-size: 16px; font-weight: 400; color: var(--ledger-text-secondary); }
.account-card-amount > span:last-child { min-width: 0; overflow-wrap: anywhere; }
.account-card-light { position: absolute; z-index: -1; inset: 0; pointer-events: none; opacity: 0; border-radius: inherit; background: radial-gradient(ellipse at var(--light-x,50%) var(--light-y,50%),color-mix(in srgb,var(--ledger-highlight) 14%,transparent),transparent 68%); transition: opacity var(--ledger-motion-hover) var(--ledger-ease-standard); }
.account-card-face[data-tilting] { will-change: transform; transition-duration: var(--ledger-motion-press); }
.account-card-face[data-tilting] .account-card-light { opacity: 1; }
.account-card-footer { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 0 12px; padding: 4px 6px 0; }
.account-card-footer :deep(a) { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; font-size: 12px; font-weight: 500; color: var(--ledger-text-secondary); transition: color var(--ledger-motion-hover) var(--ledger-ease-standard); }
.account-card-footer :deep(a.account-debt-link) { color: var(--ledger-link); }
@media (hover: hover) and (pointer: fine) {
  .account-card-actions :deep(button:not(:disabled):hover),.account-card-balance-action :deep(a:hover) { background: var(--ledger-action-subtle); }
  .account-card-footer :deep(a:hover) { color: var(--ledger-link); }
}
@media (max-width: 639px) { .account-card-face { padding: 19px; } .account-card-actions { top: 9px; right: 7px; } .account-card-amount { font-size: 26px; } }
.is-compact .account-card-face { min-height:max(178px,calc(100cqi / 1.586)); padding:18px; gap:10px; }
.is-compact .account-card-icon { width:20px; height:24px; }
.is-compact .account-card-chip { width:35px; height:26px; }
.is-compact .account-card-amount { font-size:26px; }
@media (hover: none), (pointer: coarse), (prefers-reduced-motion: reduce) {
  .account-card-face { transform: none !important; transition: none; will-change: auto; }
  .account-card-light { display: none; }
}
@media (prefers-reduced-motion: reduce) { .account-card-footer :deep(a) { transition: none; } }
</style>
