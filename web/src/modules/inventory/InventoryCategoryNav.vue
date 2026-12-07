<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ChevronDown } from '@lucide/vue'
import type { ItemCategory } from './api'
import { activeCategories } from './browse'
const props = defineProps<{ categories: ItemCategory[]; selected: string }>()
const emit = defineEmits<{ select: [id: string]; more: [] }>()
const container = ref<HTMLElement>(), width = ref(320)
let observer: ResizeObserver | undefined
onMounted(() => { observer = new ResizeObserver(entries => { width.value = entries[0]?.contentRect.width ?? 320 }); if (container.value) observer.observe(container.value) })
onBeforeUnmount(() => observer?.disconnect())
const active = computed(() => activeCategories(props.categories).sort((a,b) => a.sort_order-b.sort_order || a.name.localeCompare(b.name)))
const roots = computed(() => active.value.filter(c => !c.parent_id))
const current = computed(() => props.categories.find(c => c.id === props.selected))
const parentId = computed(() => current.value?.parent_id || current.value?.id || '')
const capacity = computed(() => Math.max(1, Math.min(3, Math.floor((width.value-150)/96))))
const visibleRoots = computed(() => roots.value.slice(0, capacity.value))
</script>
<template>
  <div ref="container" class="inventory-category-navigation">
    <nav class="inventory-category-strip" aria-label="一级分类">
      <button type="button" :aria-current="!selected?'page':undefined" @click="emit('select','')">全部</button>
      <button v-for="c in visibleRoots" :key="c.id" type="button" :title="c.name" :aria-current="parentId===c.id?'page':undefined" @click="emit('select',c.id)">{{ c.name }}</button>
      <button type="button" aria-label="所有分类" aria-haspopup="dialog" :title="parentId&&!visibleRoots.some(c=>c.id===parentId)?categories.find(c=>c.id===parentId)?.name:'所有分类'" :aria-current="parentId&&!visibleRoots.some(c=>c.id===parentId)?'page':undefined" @click="emit('more')"><span>{{ parentId&&!visibleRoots.some(c=>c.id===parentId)?categories.find(c=>c.id===parentId)?.name:'所有分类' }}</span><ChevronDown :size="14" /></button>
    </nav>

  </div>
</template>
