<script setup lang="ts">
import { computed } from 'vue'
import { isEmojiIcon, resolveIcon } from './iconCatalog'
import IconifyGlyph from './IconifyGlyph.vue'
import { validIcon } from './iconLibrary'

const props = defineProps<{
  icon: string
  size?: number
  class?: string
}>()

const isEmoji = computed(() => isEmojiIcon(props.icon || ''))

// Get Lucide icon component by name
const lucideIcon = computed(() => {
  if (isEmoji.value || !props.icon) return null
  return resolveIcon(props.icon)
})

const iconSize = computed(() => props.size ?? 20)
const emojiStyle = computed(() => ({
  width: `${iconSize.value}px`,
  height: `${iconSize.value}px`,
  fontSize: `${iconSize.value}px`,
}))
</script>

<template>
  <span v-if="isEmoji" class="dynamic-icon-emoji" :class="props.class" :style="emojiStyle">{{ icon }}</span>
  <component 
    v-else-if="lucideIcon" 
    :is="lucideIcon" 
    :size="iconSize" 
    :class="props.class"
  />
  <IconifyGlyph v-else-if="validIcon(icon || '')" :icon="icon" :size="iconSize" :class="props.class"><component :is="resolveIcon('credit-card')" :size="iconSize" /></IconifyGlyph>
  <span v-else class="dynamic-icon-emoji" :class="props.class" :style="emojiStyle">💳</span>
</template>

<style scoped>
.dynamic-icon-emoji { display:inline-flex; flex:none; align-items:center; justify-content:center; vertical-align:middle; line-height:1; }
</style>
