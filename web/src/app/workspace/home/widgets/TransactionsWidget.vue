<script setup lang="ts">
import {
  uiWidgetMuted
} from '@/design-system/uiClasses'
import dayjs from 'dayjs'
import { ReceiptText } from '@lucide/vue'
import WidgetFrame from '../WidgetFrame.vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import type { HomeReadModels } from '../readModels'
import type { Transaction } from '@/modules/transactions'
import { classificationToneStyle } from '@/modules/classification'
import { isManagedTransaction } from '@/utils/managedTransaction'
import { continuityName, continuityStyle } from '@/design-system/continuity'
defineProps<{ state: HomeReadModels['transactions']; size: 'small'|'medium'|'large'; transitionTransactionId?: string }>()
const emit = defineEmits<{ (e: 'navigate'): void; (e: 'select', transaction: Transaction): void }>()
</script>
<template>
  <WidgetFrame title="最近交易" :size="size" class="home-widget-transactions" interactive @activate="emit('navigate')">
    <template #icon><ReceiptText :size="18" aria-hidden="true" /></template>
    <p v-if="state.phase === 'error'" class="widget-error">{{ state.error }}</p>
    <div v-else-if="state.data?.length" class="transaction-list">
      <button v-for="item in state.data.slice(0, size === 'large' ? 5 : 3)" :key="item.transaction.id" type="button" class="transaction-row" :aria-label="`查看交易 ${item.transaction.remark || item.presentation.title}`" :style="continuityStyle(item.transaction.id === transitionTransactionId ? continuityName('transaction', item.transaction.id) : undefined)" @click="($event.currentTarget as HTMLElement).focus({ preventScroll: true }); isManagedTransaction(item.transaction) ? emit('navigate') : emit('select', item.transaction)">
        <span class="transaction-icon" :class="{ 'classification-tone': item.transaction.type !== 'transfer' }" :style="item.transaction.type === 'transfer' ? { backgroundColor: 'color-mix(in srgb, var(--ledger-transfer) 9%, var(--ledger-surface))' } : classificationToneStyle('category', item.transaction.category_id || item.transaction.category?.id || 'uncategorized', item.transaction.category?.color)"><DynamicIcon :icon="item.presentation.icon" :size="22" /></span>
        <span class="transaction-name"><span>{{ item.presentation.title }}</span><small class="widget-transaction-note">{{ dayjs(item.transaction.transaction_date).format('MM-DD HH:mm') }}<template v-if="item.transaction.remark"> · <span>{{ item.transaction.remark }}</span></template></small><small v-if="item.presentation.spendingNote" class="widget-transaction-note">{{ item.presentation.spendingNote }}</small></span>
        <strong :class="`amount-${item.presentation.tone}`">{{ item.displayAmount }}</strong>
      </button>
    </div>
    <p v-else :class="uiWidgetMuted">{{ state.phase === 'ready' ? '暂无交易记录' : '正在加载交易记录' }}</p>
  </WidgetFrame>
</template>
<style src="../../../../modules/classification/presentation.css"></style>
