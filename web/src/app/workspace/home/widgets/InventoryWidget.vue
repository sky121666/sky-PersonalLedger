<script setup lang="ts">
import { computed } from 'vue'
import { Package } from '@lucide/vue'
import { InventoryAttentionList, useInventoryAttention } from '@/modules/inventory'
import WidgetFrame from '../WidgetFrame.vue'
import { getInventoryReadModel, type HomeReadModels } from '../readModels'
import type { WidgetSize } from '../model'

const props = defineProps<{ state: HomeReadModels['inventory']; size: WidgetSize; preview?: boolean }>()
const emit = defineEmits<{ navigate: [] }>()
const { today, snoozed, snooze, snoozeError } = useInventoryAttention(() => !props.preview)
const rows = computed(() => getInventoryReadModel(props.state, today.value, snoozed.value))
</script>
<template>
  <WidgetFrame title="物品待办" :size="size" tone="green" interactive @activate="emit('navigate')">
    <template #icon><Package :size="18" aria-hidden="true" /></template>
    <p v-if="state.phase==='error'" class="widget-error">{{ state.error }}</p>
    <p v-else-if="!preview && state.phase!=='ready'" class="widget-meta">正在加载物品…</p>
    <InventoryAttentionList v-else-if="rows.length" :rows="rows" :disabled="preview" @snooze="snooze" />
    <button v-else type="button" class="widget-meta inventory-empty-link" @click="emit('navigate')">暂无临期或待买物品 · 去物品</button>
    <p v-if="snoozeError" role="alert">{{ snoozeError }}</p>
  </WidgetFrame>
</template>
<style scoped>
.inventory-empty-link { min-height:44px; text-align:left; white-space:normal; }
</style>
