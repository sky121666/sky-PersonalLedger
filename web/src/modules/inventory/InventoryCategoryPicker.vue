<script setup lang="ts">
import {
  uiFinanceInput,
  uiFinanceIconButton,
  uiFinanceButton
} from '@/design-system/uiClasses'
import { computed, nextTick, ref, watch } from 'vue'
import { Check, ChevronLeft, ChevronRight, Plus, Search, X } from '@lucide/vue'
import type { ItemCategory } from './api'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ItemAppearance from './ItemAppearance.vue'
import { resolveAppearance } from './domain'

const props = withDefaults(defineProps<{
  categories: ItemCategory[]
  modelValue: string
  allowCreate?: boolean
  emptyLabel?: string
}>(), { allowCreate: false, emptyLabel: '未分类' })
const emit = defineEmits<{ select: [id: string]; create: [parentId: string]; close: [] }>()
const query = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const choices = ref<HTMLElement | null>(null)
const parentChoice = ref<HTMLButtonElement | null>(null)
const ordered = computed(() => [...props.categories].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)))
const roots = computed(() => ordered.value.filter(category => !category.parent_id && !category.archived))
const available = computed(() => ordered.value.filter(category => !category.archived &&
  (!category.parent_id || roots.value.some(root => root.id === category.parent_id))))
const initial = available.value.find(category => category.id === props.modelValue)
const parentId = ref(initial ? initial.parent_id || initial.id : '')
const parent = computed(() => roots.value.find(category => category.id === parentId.value))
const term = computed(() => query.value.trim().toLocaleLowerCase())
function path(category: ItemCategory) {
  const root = roots.value.find(root => root.id === category.parent_id)
  return root ? `${root.name} / ${category.name}` : category.name
}
const displayed = computed(() => term.value
  ? available.value.filter(category => path(category).toLocaleLowerCase().includes(term.value))
  : parent.value ? available.value.filter(category => category.parent_id === parent.value!.id) : roots.value)
const showEmpty = computed(() => !term.value || props.emptyLabel.toLocaleLowerCase().includes(term.value))
const appearance = (category: ItemCategory) => resolveAppearance({ category_id: category.id, appearance: null }, props.categories)

async function choose(category: ItemCategory) {
  if (term.value || parent.value) { emit('select', category.id); return }
  parentId.value = category.id
  await nextTick()
  parentChoice.value?.focus()
}
async function back() {
  const previousId = parentId.value
  parentId.value = ''; query.value = ''
  await nextTick()
  const previous = [...(choices.value?.querySelectorAll<HTMLButtonElement>('[data-category-id]') ?? [])]
    .find(button => button.dataset.categoryId === previousId)
  ;(previous ?? searchInput.value)?.focus()
}
async function clearSearch() {
  query.value = ''
  await nextTick()
  searchInput.value?.focus({ preventScroll: true })
}
watch(parent, async value => {
  if (parentId.value && !value) {
    parentId.value = ''
    await nextTick()
    searchInput.value?.focus({ preventScroll: true })
  }
})
// The owner closes this picker on select/create and controls the editor transition.
</script>

<template>
  <AppDialog title="选择分类" sheet initial-focus="input[type=search]" @close="emit('close')">
    <div class="category-picker">
      <div class="category-search">
        <Search :size="17" aria-hidden="true" />
        <input ref="searchInput" v-model="query" type="search" aria-label="搜索分类" placeholder="搜索分类或完整路径" :class="uiFinanceInput" />
        <button v-if="query" type="button" :class="uiFinanceIconButton" aria-label="清除分类搜索" @click="clearSearch"><X :size="17" aria-hidden="true" /></button>
      </div>
      <div v-if="parent" class="category-breadcrumb">
        <button type="button" :class="uiFinanceButton" aria-label="返回一级分类" @click="back"><ChevronLeft :size="17" aria-hidden="true" />返回</button>
        <strong>{{ parent.name }}</strong>
      </div>
      <div ref="choices">
        <button v-if="parent && !term" ref="parentChoice" type="button" class="category-choice" :aria-pressed="modelValue === parent.id" @click="emit('select', parent.id)">
          <ItemAppearance class="category-appearance" :appearance="appearance(parent)" />
          <span>全部</span><Check v-if="modelValue === parent.id" :size="17" aria-hidden="true" />
        </button>
        <ul class="category-choices" aria-label="可选分类">
          <li v-for="category in displayed" :key="category.id">
            <button type="button" class="category-choice" :data-category-id="category.id"
              :aria-label="!term && !parent ? `查看子分类 ${category.name}` : `选择 ${path(category)}`"
              :aria-pressed="term || parent ? modelValue === category.id : undefined" @click="choose(category)">
              <ItemAppearance class="category-appearance" :appearance="appearance(category)" />
              <span>{{ term ? path(category) : category.name }}</span>
              <Check v-if="modelValue === category.id" :size="17" aria-hidden="true" />
              <ChevronRight v-if="!term && !parent" :size="17" aria-hidden="true" />
            </button>
          </li>
        </ul>
        <p v-if="!displayed.length && !showEmpty" class="category-empty" role="status">没有匹配的分类</p>
        <p v-else-if="!displayed.length && !term" class="category-empty" role="status">{{ parent ? '暂无子分类，可直接选择此分类。' : '暂无可选分类' }}</p>
        <button v-if="showEmpty" type="button" class="category-choice category-unassigned" :aria-pressed="modelValue === ''" @click="emit('select', '')">
          <span>{{ emptyLabel }}</span><Check v-if="modelValue === ''" :size="17" aria-hidden="true" />
        </button>
      </div>
    </div>
    <template v-if="allowCreate" #footer>
      <button type="button" :class="uiFinanceButton" @click="emit('create', parent?.id || '')"><Plus :size="17" aria-hidden="true" />{{ parent ? '新建子分类' : '新建分类' }}</button>
    </template>
  </AppDialog>
</template>

