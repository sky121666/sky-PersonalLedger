<script setup lang="ts">
import {
  uiFinanceInput
} from '@/design-system/uiClasses'
import type { Component } from 'vue'
import { computed, nextTick, ref, watch } from 'vue'
import USelectMenu from '@nuxt/ui/components/SelectMenu.vue'
import { Check, ChevronDown, CreditCard } from '@lucide/vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
const props = defineProps<{ modelValue: string; options: { value: string; label: string; detail?: string; icon?: string }[]; label: string; disabled?: boolean; searchable?: boolean; icon?: Component }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const picker = ref<{ triggerRef?: HTMLButtonElement; viewportRef?: HTMLElement } | null>(null)
const open = ref(false)
const search = ref('')
const selected = computed(() => props.options.find(option => option.value === props.modelValue))
const searchInput = computed(() => props.searchable ? {
  'aria-label': `搜索${props.label}`, placeholder: '搜索', ui: { base: uiFinanceInput },
} : false)
async function opened(value: boolean) {
  if (!value) return
  search.value = ''
  await nextTick()
  if (props.searchable) return
  const viewport = picker.value?.viewportRef
  ;(viewport?.querySelector<HTMLElement>('[aria-selected="true"]') ?? viewport?.querySelector<HTMLElement>('[role="option"]'))?.focus({ preventScroll: true })
}
function select(option: typeof props.options[number] | undefined) {
  if (option) emit('update:modelValue', option.value)
  void nextTick(() => picker.value?.triggerRef?.focus({ preventScroll: true }))
}
function leave(event: KeyboardEvent) {
  if (!open.value) return
  event.stopPropagation()
  open.value = false
  picker.value?.triggerRef?.focus({ preventScroll: true })
}
watch(() => props.disabled, value => { if (value) open.value = false })
</script>

<template>
  <div class="finance-option-picker" :data-dialog-escape-scope="open ? true : undefined" @keydown.tab.capture="leave">
    <USelectMenu ref="picker" v-model:open="open" v-model:search-term="search"
      :model-value="selected" :items="options" by="value" :disabled="disabled" :portal="false" :trailing="false"
      :aria-label="label" :data-value="modelValue" :filter-fields="['label', 'detail']" description-key="detail"
      :search-input="searchInput"
      :content="{ align: 'start', sideOffset: 6, collisionPadding: 20 }" loop
      :ui="{ base: 'finance-button finance-option-trigger', content: 'finance-option-panel', empty: 'finance-option-empty', item: 'finance-option-item', viewport: 'finance-option-list' }"
      @update:open="opened" @update:model-value="select">
      <template #default>
      <span v-if="selected?.icon" class="finance-option-glyph" aria-hidden="true"><DynamicIcon :icon="selected.icon" :size="17" /></span><component v-else :is="icon || CreditCard" :size="17" aria-hidden="true" /><span>{{ selected?.label || '请选择' }}</span><ChevronDown :size="16" aria-hidden="true" />
      </template>
      <template #item="{ item }">
        <span v-if="item.icon" class="finance-option-glyph" aria-hidden="true"><DynamicIcon :icon="item.icon" :size="18" /></span><span class="finance-option-copy"><strong>{{ item.label }}</strong><small v-if="item.detail">{{ item.detail }}</small></span><Check v-if="modelValue === item.value" :size="16" aria-hidden="true" />
      </template>
      <template #empty><p role="status" class="finance-muted p-3">没有匹配项，试试其他关键词。</p></template>
    </USelectMenu>
  </div>
</template>

<style scoped>
.finance-option-picker { position: relative; min-width: 0; }
:deep(.finance-option-trigger) { max-width: 100%; background: transparent; text-align: left; padding: 0 4px; gap: 9px; box-shadow: none; }
:deep(.finance-option-trigger > span) { flex: 1; min-width: 0; max-width: 360px; overflow-wrap: anywhere; }
.finance-option-glyph,:deep(.finance-option-trigger > .finance-option-glyph) { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 20px; min-height: 20px; color: var(--ledger-link); }
.finance-option-copy { flex: 1; min-width: 0; }
:deep(.finance-option-trigger > svg) { flex: none; color: var(--ledger-text-secondary); }
:deep(.finance-option-trigger > svg:last-child) { margin-left: 18px; transition: transform var(--ledger-motion-selection) var(--ledger-ease-standard); }
:deep(.finance-option-trigger[aria-expanded="true"] > svg:last-child) { transform: rotate(180deg); }
:deep(.finance-option-panel) { z-index: 40; width: min(360px,calc(100vw - 40px)); max-height: min(320px,45dvh,var(--reka-combobox-content-available-height,320px)); overflow-y: auto; padding: 6px; border: 1px solid var(--ledger-line); border-radius: var(--ledger-card-radius); background: var(--ledger-surface-overlay); color: var(--ledger-text); box-shadow: var(--ledger-shadow-overlay); transform-origin: top left; scrollbar-width: thin; scrollbar-color: var(--ledger-scroll-thumb) transparent; }
:deep(.finance-option-panel[data-state="open"]) { animation: finance-option-enter var(--ledger-motion-overlay-enter) var(--ledger-ease-emphasized); }
:deep(.finance-option-panel[data-state="closed"]) { animation: finance-option-exit var(--ledger-motion-overlay-exit) var(--ledger-ease-standard); pointer-events: none; }
:deep(.finance-option-panel[data-side="top"]) { transform-origin: bottom left; --option-offset: 3px; }
:deep(.finance-option-item) { display: flex; align-items: center; gap: 10px; justify-content: space-between; min-height: 54px; width: 100%; padding: 9px; border-radius: var(--ledger-control-radius); text-align: left; color: var(--ledger-text); }
:deep(.finance-option-item::before) { content: none; }
:deep(.finance-option-item[aria-selected="true"]) { background: var(--ledger-selection); color: var(--ledger-selection-text); }
:deep(.finance-option-item[data-highlighted]) { outline: 2px solid var(--ledger-focus-ring); outline-offset: -2px; }
:deep(.finance-option-list) { padding: 0; }
:deep(.finance-option-empty) { padding: 0; }
:deep(.finance-option-panel strong) { display: block; font-size: 13px; font-weight: 550; overflow-wrap: anywhere; }
:deep(.finance-option-panel small) { display: block; margin-top: 5px; font-size: 12px; color: var(--ledger-text-secondary); }
:deep(.finance-option-panel svg) { flex: none; color: var(--ledger-link); }
:deep(.finance-option-item[aria-selected="true"] small),:deep(.finance-option-item[aria-selected="true"] svg) { color: inherit; }
:deep(.finance-option-trigger:disabled),:deep(.finance-option-trigger:disabled > svg),:deep(.finance-option-trigger:disabled > .finance-option-glyph) { color: var(--ledger-text-disabled); }
@keyframes finance-option-enter {
  from { opacity: 0; transform: translateY(var(--option-offset, -3px)) scale(.985); }
  to { opacity: 1; transform: none; }
}
@keyframes finance-option-exit { to { opacity: 0; transform: translateY(var(--option-offset, -3px)) scale(.99); } }
@media (prefers-reduced-motion: reduce) {
  :deep(.finance-option-trigger > svg:last-child) { transition: none; }
  :deep(.finance-option-panel) { animation: none !important; }
}
</style>
