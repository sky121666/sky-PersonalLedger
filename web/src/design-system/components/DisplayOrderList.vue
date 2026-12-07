<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { ArrowUp, ArrowDown, Plus, ChevronDown } from '@lucide/vue'

export interface DisplayItem { id: string; label: string; fixed?: boolean }
const props = defineProps<{ items: readonly DisplayItem[]; available: readonly DisplayItem[]; disabled?: boolean }>()
const emit = defineEmits<{ move: [id: string, offset: -1 | 1]; hide: [id: string]; show: [id: string] }>()
const root = ref<HTMLElement | null>(null)
const availableList = ref<HTMLDetailsElement | null>(null)

async function move(event: MouseEvent, id: string, offset: -1 | 1) {
  const button = event.currentTarget as HTMLButtonElement
  emit('move', id, offset)
  await nextTick()
  if (button.isConnected && !button.disabled) button.focus()
  else root.value?.querySelector<HTMLElement>(`[data-display-id="${CSS.escape(id)}"] [data-hide]`)?.focus()
}
async function hide(id: string) {
  const index = props.items.findIndex(item => item.id === id)
  const neighbor = props.items[index + 1]?.id ?? props.items[index - 1]?.id
  emit('hide', id)
  await nextTick()
  const target = neighbor ? root.value?.querySelector<HTMLElement>(`[data-display-id="${CSS.escape(neighbor)}"] button:not(:disabled)`) : null
  ;(target ?? availableList.value?.querySelector<HTMLElement>('summary') ?? root.value)?.focus()
}
async function show(id: string) {
  emit('show', id)
  await nextTick()
  root.value?.querySelector<HTMLElement>(`[data-display-id="${CSS.escape(id)}"] [data-hide]`)?.focus()
}
</script>

<template>
  <section ref="root" class="display-order" tabindex="-1" aria-label="显示内容与顺序">
    <div class="display-order-heading"><h3>当前显示</h3><span>{{ items.length }} 项</span></div>
    <ol class="display-order-rows">
      <li v-for="(item, index) in items" :key="item.id" :data-display-id="item.id" class="display-order-row">
        <div class="display-order-main">
          <span class="display-order-number" aria-hidden="true">{{ index + 1 }}</span>
          <span class="display-order-label">{{ item.label }}</span>
          <span v-if="item.fixed" class="display-order-fixed">固定</span>
          <div v-else class="display-order-actions">
            <button type="button" :disabled="disabled || index === 0 || items[index - 1]?.fixed" :aria-label="`上移${item.label}`" title="上移" @click="move($event, item.id, -1)"><ArrowUp :size="16" aria-hidden="true" /></button>
            <button type="button" :disabled="disabled || index === items.length - 1 || items[index + 1]?.fixed" :aria-label="`下移${item.label}`" title="下移" @click="move($event, item.id, 1)"><ArrowDown :size="16" aria-hidden="true" /></button>
            <button data-hide type="button" :disabled="disabled" :aria-label="`不显示${item.label}`" @click="hide(item.id)"><span>不显示</span></button>
          </div>
        </div>
        <slot name="options" :item="item" />
      </li>
    </ol>
    <p v-if="!items.length" class="display-order-empty">选择下面的内容，即可显示在这里。</p>
    <details v-if="available.length" ref="availableList" class="display-order-available">
      <summary><span>添加内容 <small>{{ available.length }}</small></span><ChevronDown :size="16" aria-hidden="true" /></summary>
      <div class="display-order-rows">
        <div v-for="item in available" :key="item.id" class="display-order-main display-order-add">
          <span class="display-order-label">{{ item.label }}</span>
          <button type="button" :disabled="disabled" :aria-label="`显示${item.label}`" @click="show(item.id)"><Plus :size="16" aria-hidden="true" /><span>显示</span></button>
        </div>
      </div>
    </details>
  </section>
</template>

<style scoped>
.display-order{outline:none}.display-order-heading{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 10px}.display-order-heading h3{font-size:13px;font-weight:600}.display-order-heading>span,.display-order-fixed{font-size:12px;color:var(--fp-secondary)}.display-order-rows{padding:0;margin:0;list-style:none;border:1px solid var(--fp-line);border-radius:16px;overflow:clip}.display-order-row+.display-order-row,.display-order-add+.display-order-add{border-top:1px solid var(--fp-line)}.display-order-main{display:flex;align-items:center;gap:8px;min-height:56px;padding:4px 8px 4px 12px}.display-order-label{flex:1;min-width:0;font-size:14px;overflow-wrap:anywhere}.display-order-number{font-size:11px;color:var(--fp-secondary);font-variant-numeric:tabular-nums;width:14px;flex:none}.display-order-actions{display:flex;flex:none}.display-order-main button{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:44px;min-height:44px;border-radius:10px;color:var(--fp-secondary)}.display-order-main button:hover{background:var(--fp-blue-soft);color:var(--fp-blue)}.display-order-main button:disabled{opacity:.3;cursor:default}.display-order-main button:focus-visible,.display-order-available summary:focus-visible{outline:3px solid var(--fp-blue);outline-offset:-3px}.display-order-fixed{padding:0 8px}.display-order-available{margin-top:22px}.display-order-available summary{display:flex;align-items:center;justify-content:space-between;min-height:44px;border-radius:10px;cursor:pointer;font-size:14px;list-style:none}.display-order-available summary::-webkit-details-marker{display:none}.display-order-available small{margin-left:6px;color:var(--fp-secondary);font-size:12px}.display-order-available[open] summary{margin-bottom:8px}.display-order-available[open] summary>svg{transform:rotate(180deg)}.display-order-add>button{color:var(--fp-blue);padding:0 10px;font-size:12px}.display-order-empty{padding:20px 0;color:var(--fp-secondary);font-size:13px}@media(max-width:380px){.display-order-main{gap:4px;padding-left:8px}.display-order-number{width:10px}.display-order-label{font-size:13px}}
</style>
