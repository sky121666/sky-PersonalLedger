<script setup lang="ts">
import { ref } from 'vue'
import { TransactionCalendar } from '@/modules/transactions'
const calendar = ref<{ loadData: () => Promise<'success' | 'failed' | 'stale'> } | null>(null)
defineExpose({ loadData: () => calendar.value?.loadData() ?? Promise.resolve<'success'>('success') })
defineProps<{ size: 'small'|'medium'|'large'; preview?: boolean; hideAmounts?: boolean }>()
const emit = defineEmits<{ (e: 'navigate'): void; (e: 'select', date: string): void }>()
</script>
<template>
  <TransactionCalendar ref="calendar" role="region" aria-label="收支日历" :preview="preview" :hide-amounts="hideAmounts" @select="emit('select', $event)" />
</template>
