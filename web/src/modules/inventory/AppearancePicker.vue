<script setup lang="ts">
import {
  uiFinanceButton,
  uiFinancePrimaryButton
} from '@/design-system/uiClasses'
import { ref } from 'vue'
import type { Appearance } from './api'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ItemAppearance from './ItemAppearance.vue'
import { validIcon } from '@/design-system/icons/iconLibrary'
import IconLibraryBrowser from '@/design-system/icons/IconLibraryBrowser.vue'
const props = defineProps<{ value: Appearance | null; defaultAppearance: Appearance }>()
const emit = defineEmits<{ close: []; select: [value: Appearance | null] }>()
const selected = ref<Appearance | null>(props.value ? { ...props.value } : null)
const mode = ref<'icon' | 'emoji'>('icon')
const color = ref(props.value?.color || '#007aff')
const emoji = ['📦','🥬','🍎','🥩','🐟','🥚','🥛','🌾','🍞','🍪','🧃','🧂','🥟','🧻','🪥','🧴','🧽','🫧','🗑️','🍼','👶','💊','🩹','🩺','🧰','🔌','🍳','🪑','💻','👕','✏️','🐾']
function chooseIcon(id: string) { if (validIcon(id)) selected.value = { kind: 'icon', value: id, color: color.value } }
function applyColor() { if (selected.value?.kind === 'icon') selected.value = { ...selected.value, color: color.value } }
</script>
<template>
  <AppDialog title="选择外观" @close="emit('close')">
    <div class="appearance-preview"><ItemAppearance :appearance="selected || defaultAppearance" /><div><strong>{{ selected ? '自定义外观' : '跟随分类' }}</strong><small v-if="selected?.kind === 'icon'">{{ selected.value }}</small></div><button :class="uiFinanceButton" @click="selected = null">恢复默认</button></div>
    <div class="inventory-tabs" role="group" aria-label="外观类型"><button :aria-pressed="mode === 'icon'" @click="mode = 'icon'">图标库</button><button :aria-pressed="mode === 'emoji'" @click="mode = 'emoji'">Emoji</button></div>
    <template v-if="mode === 'icon'">
      <IconLibraryBrowser :selected="selected?.kind === 'icon' ? selected.value : ''" :color="color" @select="chooseIcon" />
      <label class="icon-color">单色图标颜色<input v-model="color" type="color" @input="applyColor" /></label>
    </template>
    <div v-else class="icon-grid"><button v-for="value in emoji" :key="value" :aria-label="`选择 ${value}`" :aria-pressed="selected?.value === value" @click="selected = {kind:'emoji', value, color:'#007aff'}">{{ value }}</button></div>
    <template #footer><button :class="uiFinanceButton" @click="emit('close')">取消</button><button :class="uiFinancePrimaryButton" @click="emit('select', selected)">使用此外观</button></template>
  </AppDialog>
</template>
