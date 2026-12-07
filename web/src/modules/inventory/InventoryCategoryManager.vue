<script setup lang="ts">
import {
  uiFinanceIconButton,
  uiFinanceButton
} from '@/design-system/uiClasses'
import { computed, ref, useId, watch } from 'vue'
import { Archive, ArchiveRestore, ChevronRight, MoreHorizontal, Pencil, Plus, Trash2 } from '@lucide/vue'
import type { ItemCategory } from './api'
import ActionMenu from '@/design-system/components/ActionMenu.vue'
import ItemAppearance from './ItemAppearance.vue'
import { resolveAppearance } from './domain'

const props = defineProps<{ categories: ItemCategory[]; query: string; archived: boolean; busy?: boolean }>()
const emit = defineEmits<{ edit: [category: ItemCategory]; action: [action: string, category: ItemCategory]; create: [parentId: string] }>()
const id = useId()
const expanded = ref(new Set<string>())
const term = computed(() => props.query.trim().toLocaleLowerCase())
const groups = computed(() => {
  const ordered = [...props.categories].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
  return ordered.filter(category => !category.parent_id).map(root => ({
    root,
    children: ordered.filter(category => category.parent_id === root.id &&
      (category.archived || root.archived) === props.archived &&
      `${root.name} / ${category.name}`.toLocaleLowerCase().includes(term.value)),
  })).filter(group => (group.root.archived === props.archived && group.root.name.toLocaleLowerCase().includes(term.value)) || group.children.length)
})
const isExpanded = (root: ItemCategory) => expanded.value.has(root.id)
function toggle(root: ItemCategory) {
  if (expanded.value.has(root.id)) expanded.value.delete(root.id)
  else expanded.value.add(root.id)
}
watch(groups, () => {
  expanded.value = new Set(groups.value.filter(group => term.value || expanded.value.has(group.root.id)).map(group=>group.root.id))
}, { immediate: true })
const appearance = (category: ItemCategory) => resolveAppearance({ category_id: category.id, appearance: null }, props.categories)
const actions = (category: ItemCategory) => [
  { id: 'edit', label: '编辑', icon: Pencil },
  { id: 'archive', label: category.archived ? '恢复' : '归档', icon: category.archived ? ArchiveRestore : Archive },
  { id: 'delete', label: '删除', icon: Trash2, danger: true },
]
function edit(event: MouseEvent, category: ItemCategory) {
  // Safari does not focus a button on pointer activation. Give AppDialog a
  // stable return target before opening it, including after the row is renamed.
  ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
  act('edit', category)
}
function act(action: string, category: ItemCategory) {
  if (props.busy) return
  if (action === 'edit') emit('edit', category)
  else emit('action', action, category)
}
</script>

<template>
  <div class="category-manager" :aria-busy="busy">
    <ul v-if="groups.length" class="category-tree" aria-label="物品分类">
      <li v-for="group in groups" :key="group.root.id" class="category-group">
        <div class="category-row">
          <button type="button" class="category-main" :aria-label="`${isExpanded(group.root) ? '收起' : '展开'}分类 ${group.root.name}`"
            :aria-expanded="isExpanded(group.root)" :aria-controls="`${id}-${group.root.id}`" @click="toggle(group.root)">
            <ChevronRight class="category-chevron" :class="{ 'is-open': isExpanded(group.root) }" :size="16" aria-hidden="true" />
            <ItemAppearance class="category-appearance" :appearance="appearance(group.root)" />
            <span><strong>{{ group.root.name }}</strong><small v-if="group.root.archived">已归档</small><small v-else-if="archived">上级分类</small></span>
          </button>
          <button type="button" :class="uiFinanceIconButton" :disabled="busy" :aria-label="`编辑分类 ${group.root.name}`" @click="edit($event, group.root)"><Pencil :size="16" aria-hidden="true" /></button>
          <ActionMenu v-if="!busy" compact :label="`分类操作 ${group.root.name}`" :actions="actions(group.root)" @action="act($event, group.root)" />
          <button v-else type="button" :class="uiFinanceIconButton" disabled :aria-label="`分类操作 ${group.root.name}`"><MoreHorizontal :size="19" aria-hidden="true" /></button>
        </div>
        <ul v-show="isExpanded(group.root)" :id="`${id}-${group.root.id}`" class="category-children" :aria-label="`${group.root.name}的子分类`">
          <li v-for="category in group.children" :key="category.id" class="category-row">
            <button type="button" class="category-main" :disabled="busy" :aria-label="`编辑分类 ${category.name}`" @click="edit($event, category)">
              <ItemAppearance class="category-appearance" :appearance="appearance(category)" />
              <span><strong>{{ category.name }}</strong><small v-if="category.archived">已归档</small><small v-else-if="group.root.archived">上级已归档</small></span>
            </button>
            <ActionMenu v-if="!busy" compact :label="`分类操作 ${category.name}`" :actions="actions(category)" @action="act($event, category)" />
            <button v-else type="button" :class="uiFinanceIconButton" disabled :aria-label="`分类操作 ${category.name}`"><MoreHorizontal :size="19" aria-hidden="true" /></button>
          </li>
          <li v-if="!archived && !group.root.archived" class="category-add">
            <button type="button" :class="uiFinanceButton" :disabled="busy" :aria-label="`在 ${group.root.name} 下添加子分类`" @click="emit('create', group.root.id)"><Plus :size="16" aria-hidden="true" />添加子分类</button>
          </li>
        </ul>
      </li>
    </ul>
    <section v-else class="category-empty" role="status">
      <h2>{{ term ? '没有匹配的分类' : archived ? '没有归档分类' : '还没有物品分类' }}</h2>
      <p v-if="term">试试其他关键词或清除搜索。</p>
      <button v-else-if="!archived" type="button" :class="uiFinanceButton" :disabled="busy" @click="emit('create', '')"><Plus :size="16" aria-hidden="true" />新增第一个分类</button>
    </section>
  </div>
</template>

