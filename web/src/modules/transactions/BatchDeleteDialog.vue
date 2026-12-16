<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef } from 'vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { uiFinanceButton, uiFinanceDangerButton, uiWarningCard } from '@/design-system/uiClasses'
import { currentQueryIdentity } from '@/platform/query'
import { toast } from '@/composables/useToast'
import type { TransactionDetail } from './api'
import { readBatch } from './batchUpdate'
import { transactionCommands } from './commands'

const props = defineProps<{ ids: string[] }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const owner = currentQueryIdentity()
const ids = [...props.ids]
const controller = new AbortController()
const rows = shallowRef<TransactionDetail[]>([])
const loading = ref(false)
const deleting = ref(false)
const error = ref('')
onBeforeUnmount(() => controller.abort())

function attachmentLabel(images: string) {
  try {
    const parsed: unknown = JSON.parse(images || '[]')
    if (Array.isArray(parsed)) return parsed.length ? ' · 附件 ' + parsed.length + ' 个' : ''
  } catch { /* Legacy attachment metadata can be unreadable. */ }
  return ' · 附件待核对'
}

async function refresh() {
  if (loading.value || deleting.value || controller.signal.aborted) return
  loading.value = true
  error.value = ''
  rows.value = []
  try {
    const details = await readBatch(owner, ids, controller.signal)
    if (controller.signal.aborted) return
    if (details.some(row => (row.user_id !== undefined && row.user_id !== owner.userId)
      || !Number.isFinite(row.amount) || !/^\d+(?:\.\d{1,2})?$/.test(String(row.amount))
      || typeof row.transaction_date !== 'string' || !row.transaction_date)) throw Error()
    rows.value = details.map(row => ({ ...row }))
  } catch {
    error.value = '无法核对全部交易，已保留选择。请刷新或返回重新选择。'
  } finally {
    loading.value = false
  }
}
void refresh()

async function submit() {
  if (loading.value || deleting.value || error.value || !rows.value.length || controller.signal.aborted) return
  if (JSON.stringify(props.ids) !== JSON.stringify(ids)) {
    rows.value = []
    error.value = '选择已变化，请返回重新选择。'
    return
  }
  deleting.value = true
  try {
    await transactionCommands.batchDelete(owner, rows.value)
    if (controller.signal.aborted) return
    toast.success('已删除 ' + ids.length + ' 笔交易')
    emit('saved')
  } catch (e) {
    const failure = e as { status?: number; code?: number } | null
    error.value = failure?.code === 40914 || failure?.status === 409
      ? '交易已变化，整批未删除。已保留选择，请刷新后重新核对。'
      : '删除结果待核对，已保留选择。请刷新后再操作。'
  } finally {
    rows.value = []
    deleting.value = false
  }
}
</script>

<template>
  <AppDialog title="批量删除" :busy="deleting" @close="emit('close')">
    <p v-if="loading" role="status">正在核对 {{ ids.length }} 笔交易…</p>
    <p v-else-if="error" role="alert" :class="uiWarningCard">{{ error }}</p>
    <template v-else>
      <strong role="status">将删除 {{ ids.length }} 笔交易，删除后无法恢复。</strong>
      <ul class="batch-review">
        <li v-for="row in rows" :key="row.id">
          <strong>{{ row.type === 'income' ? '收入' : '支出' }} {{ row.amount.toFixed(2) }} · {{ row.category?.name || '未分类' }}</strong>
          <span>{{ row.transaction_date.slice(0, 16).replace('T', ' ') }} · {{ row.account?.name || row.account_id }}{{ attachmentLabel(row.images) }}</span>
          <span v-if="row.remark">{{ row.remark }}</span>
        </li>
      </ul>
    </template>
    <template #footer>
      <button type="button" :class="uiFinanceButton" :disabled="deleting" @click="emit('close')">取消</button>
      <button v-if="error" type="button" :class="uiFinanceButton" @click="refresh">刷新并重新核对</button>
      <button v-else-if="rows.length" type="button" :class="uiFinanceDangerButton" :disabled="deleting" @click="submit">
        {{ deleting ? '删除中…' : '确认删除 ' + rows.length + ' 笔' }}
      </button>
    </template>
  </AppDialog>
</template>

<style scoped>
.batch-review li { display: grid; gap: 4px; padding: 12px 0; overflow-wrap: anywhere; border-bottom: 1px solid var(--fp-line); }
.batch-review span { font-size: .875rem; color: var(--fp-secondary); }
</style>
