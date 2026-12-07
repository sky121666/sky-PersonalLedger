<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Check, ChevronDown, Search, X } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import IconLibraryBrowser from '@/design-system/icons/IconLibraryBrowser.vue'
import { validIcon } from '@/design-system/icons/iconLibrary'
import { commonIconOptions, defaultEmojiOptions, canonicalIcon, iconLabel, isEmojiIcon, matchingIcons, type IconContext, type IconOption } from './iconCatalog'

const props = withDefaults(defineProps<{ modelValue: string; maxIdLength?: number; defaultIcons?: string[]; emojiOptions?: IconOption[]; compact?: boolean; label?: string; color?: string; context?: IconContext }>(), { maxIdLength: 50, context: 'account' })
const safeColor = computed(() => /^#[\da-f]{6}$/i.test(props.color || '') ? props.color : undefined)
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const open = ref(false)
const trigger = ref<HTMLButtonElement | null>(null)
const search = ref<HTMLInputElement | null>(null)
const query = ref('')
const kind = ref<'icon' | 'library' | 'emoji'>('icon')
const options = computed(() => matchingIcons(kind.value === 'icon' ? commonIconOptions(props.context) : (props.emojiOptions ?? defaultEmojiOptions), query.value))
const selectedLabel = computed(() => commonIconOptions(props.context).find(option => option.value === canonicalIcon(props.modelValue))?.label ?? iconLabel(props.modelValue))

function show() {
  query.value = ''
  kind.value = validIcon(props.modelValue) ? 'library' : isEmojiIcon(props.modelValue) ? 'emoji' : 'icon'
  open.value = true
}
function select(value: string) {
  if (value.length > props.maxIdLength) return
  emit('update:modelValue', value)
  open.value = false
}
async function clear() {
  query.value = ''
  await nextTick()
  search.value?.focus()
}
</script>

<template>
  <button ref="trigger" type="button" class="shared-icon-trigger" :class="{ 'shared-icon-compact': compact }" aria-haspopup="dialog"
    :aria-expanded="open" :aria-label="label || `选择图标，当前${selectedLabel}`" @click="show">
    <span class="shared-icon-trigger-glyph" :style="{ color: safeColor }" aria-hidden="true"><DynamicIcon :icon="modelValue" :size="compact ? 28 : 20" /></span>
    <span v-if="!compact" class="shared-icon-trigger-label">{{ selectedLabel }}</span>
    <ChevronDown v-if="!compact" class="shared-icon-trigger-arrow" :size="16" aria-hidden="true" />
  </button>
  <AppDialog v-if="open" title="选择图标" sheet :return-focus="trigger" @close="open = false">
    <div class="shared-icon-picker">
      <div class="shared-icon-tools">
        <div class="shared-icon-kinds" role="group" aria-label="图标样式">
          <button type="button" :aria-pressed="kind === 'icon'" @click="kind = 'icon'">常用</button>
          <button type="button" :aria-pressed="kind === 'library'" @click="kind = 'library'">全部图标库</button>
          <button type="button" :aria-pressed="kind === 'emoji'" @click="kind = 'emoji'">表情</button>
        </div>
        <div v-if="kind !== 'library'" class="shared-icon-search">
          <Search :size="17" aria-hidden="true" />
          <input ref="search" v-model="query" type="search" aria-label="搜索图标" autocomplete="off" spellcheck="false" placeholder="搜索名称或关键词…" />
          <button v-if="query" type="button" aria-label="清除图标搜索" @click="clear"><X :size="16" /></button>
        </div>
      </div>
      <div v-if="kind === 'library'" class="shared-icon-library"><IconLibraryBrowser :selected="modelValue" :max-id-length="maxIdLength" :default-icons="defaultIcons" :color="color" @select="select" /></div>
      <div v-else class="shared-icon-results">
        <div v-if="options.length" class="shared-icon-grid" role="group" aria-label="可选图标">
          <button v-for="option in options" :key="option.value" type="button" :aria-label="`使用${option.label}图标`"
            :aria-pressed="canonicalIcon(modelValue) === option.value" :disabled="option.value.length > maxIdLength" @click="select(option.value)">
            <span class="shared-icon-option-glyph" aria-hidden="true"><DynamicIcon :icon="option.value" :size="24" /></span>
            <span class="shared-icon-option-label" aria-hidden="true">{{ option.label !== option.value ? option.label : '' }}</span>
            <Check v-if="canonicalIcon(modelValue) === option.value" class="shared-icon-check" :size="12" aria-hidden="true" />
          </button>
        </div>
        <div v-else class="shared-icon-empty" role="status">
          <span>没有匹配的{{ kind === 'icon' ? '图标' : '表情' }}</span>
          <button type="button" @click="clear">清除搜索</button>
        </div>
      </div>
    </div>
  </AppDialog>
</template>

<style src="./icon-picker.css"></style>
