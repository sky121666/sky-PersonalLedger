<script setup lang="ts">
import { Check } from '@lucide/vue'

const props = withDefaults(defineProps<{ modelValue: string; colors: string[]; label?: string }>(), { label: '颜色' })
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

function selected(color: string) {
  return props.modelValue.toLowerCase() === color.toLowerCase()
}

function checkColor(color: string) {
  if (!/^#[\da-f]{6}$/i.test(color)) return 'var(--fp-ink)'
  const channels = [1, 3, 5].map(offset => {
    const channel = parseInt(color.slice(offset, offset + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
  return luminance > 0.179 ? '#000000' : '#FFFFFF'
}
</script>

<template>
  <fieldset class="shared-color-picker">
    <legend>{{ label }}</legend>
    <div class="shared-color-options">
      <button v-for="color in colors" :key="color" type="button" class="shared-color-option"
        :aria-label="`选择颜色 ${color}`" :aria-pressed="selected(color)" :title="color"
        @click="emit('update:modelValue', color)">
        <span class="shared-color-swatch" :style="{ backgroundColor: color }" aria-hidden="true">
          <Check v-if="selected(color)" :size="16" :stroke-width="2.5" :style="{ color: checkColor(color) }" />
        </span>
      </button>
    </div>
  </fieldset>
</template>

<style src="./color-picker.css"></style>
