<script setup lang="ts">
import { computed, ref } from 'vue'
import type { InventoryItem, ItemCategory, StockBatch } from './api'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ItemAppearance from './ItemAppearance.vue'
import { expiryState, resolveAppearance, statusLabels } from './domain'
import { uiFinanceButton, uiFinancePrimaryButton, uiInventoryHint } from '@/design-system/uiClasses'
import { batchExpiryLabel, formatBatchQuantity, formatOpenedDays } from './itemDisplay'

const props = defineProps<{
  item: InventoryItem
  categories: ItemCategory[]
  location: string
  today: string
  returnFocus: HTMLElement | null
  fallbackFocus: HTMLElement | null
  error?: string
  disabled?: boolean
  continuityName?: string
}>()
const emit = defineEmits<{
  close: []
  edit: [trigger: HTMLElement]
  updateBatch: [batch: StockBatch, trigger: HTMLElement]
  restock: [trigger: HTMLElement]
  archive: []
  toggleRestock: []
  step: [batch: StockBatch, delta: number]
  finish: [batch: StockBatch]
}>()
const allDetailLocations = ref(false)
const detailBatches = computed(() => props.item.batches.filter(batch => !props.location || allDetailLocations.value || batch.location === props.location))
</script>

<template>
  <AppDialog :title="item.name" :return-focus="returnFocus" :fallback-focus="fallbackFocus" :continuity-name="continuityName" @close="emit('close')">
    <div class="inventory-detail"><div class="appearance-preview"><ItemAppearance :appearance="resolveAppearance(item, categories)" /><div><strong>{{ item.spec || categories.find(category => category.id === item.category_id)?.name || '未分类' }}</strong><small>{{ item.archived?'已归档':`${item.batches.length} 批库存` }}</small></div><button :class="uiFinanceButton" :disabled="disabled" @click="emit('edit', $event.currentTarget as HTMLElement)">编辑物品</button></div>
      <p v-if="item.barcode" class="inventory-barcode">条码 {{ item.barcode }}</p>
      <p v-if="location&&!allDetailLocations" :class="uiInventoryHint">当前显示：{{ location }} <button class="inventory-link" @click="allDetailLocations=true">查看全部存放</button></p>
      <p v-if="error" role="alert">{{ error }}</p>
      <button v-if="!item.archived" :class="uiFinanceButton" :disabled="disabled" @click="emit('toggleRestock')">{{ item.need_restock?'移出待买':'加入待买' }}</button>
      <h3>存放与到期</h3><div v-for="batch in detailBatches" :key="batch.id" class="inventory-batch"><div><strong>{{ batch.location||'未设位置' }}</strong><span class="stock-badge" :data-state="batch.status">{{ statusLabels[batch.status] }}</span><p :class="{'inventory-warning':batch.status!=='none'&&['expired','soon'].includes(expiryState(batch.expires_on,today))}">{{ batchExpiryLabel(batch.expires_on, today) }}</p><template v-if="batch.status !== 'none'">
          <p v-if="batch.quantity">{{ formatBatchQuantity(batch.quantity, batch.unit) }}</p>
          <p v-if="batch.opened_on">{{ formatOpenedDays(batch.opened_on, today) }}</p>
        </template>
        <small v-if="batch.confirmed_on">上次确认 {{ batch.confirmed_on }}</small></div><span class="inventory-batch-actions">
        <span v-if="!item.archived && batch.status !== 'none' && batch.quantity != null && batch.quantity > 0" class="inventory-step">
          <button :class="uiFinanceButton" :disabled="disabled" @click="emit('step',batch,-1)">-1</button>
          <button :class="uiFinanceButton" :disabled="disabled || batch.quantity > 999999" @click="emit('step',batch,1)">+1</button>
        </span>
        <button v-if="!item.archived && batch.status!=='none'" :class="uiFinanceButton" :disabled="disabled" @click="emit('finish',batch)">标记用完</button><button :class="uiFinanceButton" :aria-label="`更新库存 ${batch.expires_on||'未填日期'} ${batch.location}`" :disabled="disabled || item.archived" @click="emit('updateBatch', batch, $event.currentTarget as HTMLElement)">更新状态</button></span></div>
      <p :class="uiInventoryHint">用完后可编辑状态恢复。</p>
    </div>
    <template #footer><button :class="uiFinanceButton" :disabled="disabled" @click="emit('archive')">{{ item.archived?'恢复物品':'归档物品' }}</button><button v-if="!item.archived" :class="uiFinancePrimaryButton" :disabled="disabled" @click="emit('restock', $event.currentTarget as HTMLElement)">补一批</button></template>
  </AppDialog>
</template>
