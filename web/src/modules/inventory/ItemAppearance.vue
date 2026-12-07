<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Package, Carrot, Apple, Fish, Egg, Milk, Pill, Beef, Refrigerator, Shirt, Cat, Utensils, Wrench, Droplet, GlassWater } from '@lucide/vue'
import type { Appearance } from './api'
import { iconURL } from '@/design-system/icons/iconLibrary'
const props = defineProps<{ appearance: Appearance | null }>()
const localIcons = { 'lucide:package':Package,'mdi:carrot':Carrot,'mdi:food-apple':Apple,'mdi:fish':Fish,'mdi:egg':Egg,'mdi:bottle-soda':GlassWater,'lucide:pill':Pill,'lucide:milk':Milk,'lucide:beef':Beef,'lucide:refrigerator':Refrigerator,'lucide:shirt':Shirt,'lucide:cat':Cat,'lucide:utensils':Utensils,'lucide:wrench':Wrench,'lucide:soap-dispenser-droplet':Droplet }
const localIcon = computed(() => props.appearance?.kind==='icon' ? localIcons[props.appearance.value as keyof typeof localIcons] : null)
const safeColor = computed(() => /^#[\da-f]{6}$/i.test(props.appearance?.color || '') ? props.appearance?.color : undefined)
const failed = ref(false)
const url = computed(() => props.appearance?.kind === 'icon' ? iconURL(props.appearance.value, props.appearance.color) : '')
watch(url, () => { failed.value = false })
</script>
<template>
  <span class="item-appearance" aria-hidden="true">
    <span v-if="appearance?.kind === 'emoji'">{{ appearance.value }}</span>
    <component v-else-if="localIcon && (failed || appearance?.value.startsWith('lucide:'))" :is="localIcon" :size="23" :stroke-width="1.7" :style="{color:safeColor}" />
    <img v-else-if="url && !failed" :src="url" alt="" loading="lazy" referrerpolicy="no-referrer" @error="failed = true" />
    <Package v-else :size="22" :stroke-width="1.6" />
  </span>
</template>
<style scoped>
.item-appearance { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 40px; height: 40px; border-radius: 12px; background: var(--fp-soft); color: var(--fp-secondary); font-size: 23px; }
.item-appearance img { width: 25px; height: 25px; object-fit: contain; }
</style>
