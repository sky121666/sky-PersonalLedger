<script setup lang="ts">
import { ref } from 'vue'
import type { Component } from 'vue'
import UButton from '@nuxt/ui/components/Button.vue'
import { optionIndex } from './optionNavigation'
import { useSelectionIndicator } from '../useSelectionIndicator'
const props = defineProps<{
  modelValue: string
  options: readonly { value: string; label: string; icon?: Component }[]
  label: string
  disabled?: boolean
  solid?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const root = ref<HTMLElement | null>(null)
const marker = ref<HTMLElement | null>(null)
useSelectionIndicator(root, marker, () => [props.modelValue, props.options], '[aria-pressed="true"]')
function keyboard(event: KeyboardEvent, index: number) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || props.disabled) return
  event.preventDefault()
  const next = optionIndex(event.key, index, props.options.length)
  if (next === undefined) return
  const option = props.options[next]
  if (!option) return
  emit('update:modelValue', option.value)
  root.value?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus({ preventScroll: true })
}
</script>

<template>
  <div ref="root" class="finance-selection" :class="{ 'is-solid': solid }" role="group" :aria-label="label" :aria-disabled="disabled || undefined">
    <span ref="marker" class="finance-selection-marker" aria-hidden="true"></span>
    <UButton v-for="(option, index) in options" :key="option.value" type="button" color="neutral" variant="ghost" :ui="{ base: 'font-normal' }" :disabled="disabled"
      :aria-pressed="modelValue === option.value" @click="emit('update:modelValue', option.value)" @keydown="keyboard($event, index)">
      <component :is="option.icon" v-if="option.icon" :size="17" aria-hidden="true" />{{ option.label }}
    </UButton>
  </div>
</template>
