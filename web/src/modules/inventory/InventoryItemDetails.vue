<script setup lang="ts">
import { computed, ref } from 'vue'
import type { InventoryItem, ItemCategory, StockBatch } from './api'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ItemAppearance from './ItemAppearance.vue'
import { expiryState, resolveAppearance, statusLabels } from './domain'
import { uiFinanceButton, uiFinancePrimaryButton, uiInventoryHint } from '@/design-system/uiClasses'
import { batchExpiryLabel } from './itemDisplay'

const props = defineProps<{
  item: InventoryItem
  categories: ItemCategory[]
  location: string
  today: string
  returnFocus: HTMLElement | null
  fallbackFocus: HTMLElement | null
  disabled?: boolean
  continuityName?: string
}>()
const emit = defineEmits<{
  close: []
  edit: [trigger: HTMLElement]
  updateBatch: [batch: StockBatch, trigger: HTMLElement]
  restock: [trigger: HTMLElement]
  archive: []
}>()
const allDetailLocations = ref(false)
const detailBatches = computed(() => props.item.batches.filter(batch => !props.location || allDetailLocations.value || batch.location === props.location))
</script>

<template>
  <AppDialog :title="item.name" :return-focus="returnFocus" :fallback-focus="fallbackFocus" :continuity-name="continuityName" @close="emit('close')">
    <div class="inventory-detail"><div class="appearance-preview"><ItemAppearance :appearance="resolveAppearance(item, categories)" /><div><strong>{{ item.spec || categories.find(category => category.id === item.category_id)?.name || '未分类' }}</strong><small>{{ item.archived?'已归档':`${item.batches.length} 批库存` }}</small></div><button :class="uiFinanceButton" :disabled="disabled" @click="emit('edit', $event.currentTarget as HTMLElement)">编辑物品</button></div>
      <p v-if="location&&!allDetailLocations" :class="uiInventoryHint">当前显示：{{ location }} <button class="inventory-link" @click="allDetailLocations=true">查看全部存放</button></p>
      <h3>存放与到期</h3><div v-for="batch in detailBatches" :key="batch.id" class="inventory-batch"><div><strong>{{ batch.location||'未设位置' }}</strong><span class="stock-badge" :data-state="batch.status">{{ statusLabels[batch.status] }}</span><p :class="{'inventory-warning':batch.status!=='none'&&['expired','soon'].includes(expiryState(batch.expires_on,today))}">{{ batchExpiryLabel(batch.expires_on, today) }}</p><small v-if="batch.confirmed_on">上次确认 {{ batch.confirmed_on }}</small></div><button :class="uiFinanceButton" :aria-label="`更新库存 ${batch.expires_on||'未填日期'} ${batch.location}`" :disabled="disabled || item.archived" @click="emit('updateBatch', batch, $event.currentTarget as HTMLElement)">更新状态</button></div>
      <p :class="uiInventoryHint">用完后可编辑状态恢复。</p>
    </div>
    <template #footer><button :class="uiFinanceButton" :disabled="disabled" @click="emit('archive')">{{ item.archived?'恢复物品':'归档物品' }}</button><button v-if="!item.archived" :class="uiFinancePrimaryButton" :disabled="disabled" @click="emit('restock', $event.currentTarget as HTMLElement)">补一批</button></template>
  </AppDialog>
</template>
