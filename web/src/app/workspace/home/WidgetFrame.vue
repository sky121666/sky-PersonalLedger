<script setup lang="ts">
import { computed, inject } from 'vue'
import { ChevronRight } from '@lucide/vue'
import { homeWidgetContinuityKey } from './continuity'
import { continuityStyle } from '@/design-system/continuity'
import '@/assets/home-cards.css'
const props = defineProps<{
  title: string
  size: 'small' | 'medium' | 'large'
  tone?: 'default' | 'blue' | 'green' | 'amber' | 'violet' | 'cyan' | 'assets'
  interactive?: boolean
  continuityName?: string
}>()
const emit = defineEmits<{ (e: 'activate'): void }>()
const inheritedContinuityName = inject(homeWidgetContinuityKey, undefined)
const resolvedContinuityName = computed(() => props.continuityName ?? inheritedContinuityName?.value)
</script>

<template>
  <article
    class="home-widget"
    :class="[`home-widget-${size}`, tone && `home-widget-${tone}`, { 'home-widget-interactive': interactive }]"
    :data-interactive="interactive || undefined"
    :aria-label="title"
  >
    <header class="home-widget-header">
      <h3 :style="continuityStyle(resolvedContinuityName)"><slot name="icon" />{{ title }}</h3>
      <slot name="controls" />
      <button v-if="interactive" type="button" class="widget-link" aria-label="查看详情" @click.stop="emit('activate')">
        <slot name="badge"><ChevronRight :size="16" aria-hidden="true" /></slot>
      </button>
      <slot v-else name="badge" />
    </header>
    <div class="home-widget-body" :aria-label="`${title}内容`"><slot /></div>
    <footer v-if="$slots.footer" class="home-widget-footer">
      <slot name="footer" />
    </footer>
  </article>
</template>
