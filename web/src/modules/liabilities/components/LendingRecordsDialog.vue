<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import dayjs from 'dayjs'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { retryWithFocus } from '@/design-system/retryFocus'
import type { Account } from '@/modules/accounts'
import { FileUpload, transactionQueries } from '@/modules/transactions'
import { ledgerQueryKey, useQueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { lendingApi, type Lending, type LendingRecord } from '../lendingApi'

const props = defineProps<{
  lending: Lending
  accounts: readonly Pick<Account, 'id' | 'name'>[]
  returnFocus: HTMLElement | null
  fallbackFocus: HTMLElement | null
}>()
const emit = defineEmits<{ close: [] }>()
const recordsContent = ref<HTMLElement | null>(null)
const identity = useQueryIdentity()
const records = useQuery(computed(() => ({
  queryKey: ledgerQueryKey(identity.value, 'lendings', 'records', { lendingId: props.lending.id }),
  enabled: identity.value.userId !== null,
  queryFn: ({ signal }: { signal: AbortSignal }) => lendingApi.getRecords(props.lending.id, sessionRequestOptions(identity.value, signal)),
})))
const sortedRecords = computed(() => [...(records.data.value ?? [])].sort((first, second) => second.record_date.localeCompare(first.record_date)))
const selectedRecord = ref<LendingRecord | null>(null)
const transaction = useQuery(computed(() => transactionQueries.detail(identity.value, selectedRecord.value?.transaction_id || '')))
const transactionType = computed(() => ({ income: '收入', expense: '支出', transfer: '转账' })[transaction.data.value?.type || 'expense'])
function money(value: number) {
  return `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function recordAccount(record: LendingRecord) {
  return record.account?.name || props.accounts.find(account => account.id === record.account_id)?.name || (record.account_id ? '账户信息暂不可用' : '未关联账户')
}
function retryTransaction(event: Event) {
  const region = event.currentTarget instanceof Element
    ? event.currentTarget.closest<HTMLElement>('[aria-label="关联交易详情"]') : null
  return retryWithFocus(event, () => transaction.refetch(), () => region)
}
</script>

<template>
  <AppDialog title="还款记录" :return-focus="returnFocus" :fallback-focus="fallbackFocus" sheet @close="emit('close')">
    <section ref="recordsContent" class="lending-records" tabindex="-1" aria-label="逐笔还款记录">
    <p class="mb-4 break-words text-sm font-semibold">{{ lending.contact_name }}</p>
    <!-- Keep the retry node mounted: removing focused nodes invokes the dialog's focus trap before retryWithFocus finishes. -->
    <div v-show="records.isError.value" role="alert" class="finance-notice is-warning mb-4 p-3 text-sm">
      <p>{{ records.error.value?.message || '还款记录加载失败' }}</p>
      <button type="button" class="finance-button is-subtle mt-2" :disabled="records.isFetching.value || !records.isError.value" :aria-busy="records.isFetching.value" @click="retryWithFocus($event, () => records.refetch(), () => recordsContent)">{{ records.isFetching.value ? '正在重新加载…' : '重新加载还款记录' }}</button>
    </div>
    <p v-if="records.isFetching.value" role="status" class="finance-muted">正在加载还款记录…</p>
    <p v-else-if="!records.isError.value && !sortedRecords.length" class="finance-muted">暂无逐笔记录</p>
    <div class="space-y-4">
      <article v-for="record in sortedRecords" :key="record.id" class="finance-card min-w-0 p-4">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0 text-sm">
            <p>{{ record.type === 'additional' ? '追加借贷' : lending.type === 'lend_out' ? '收到还款' : '偿还借款' }}</p>
            <p class="mt-1 finance-muted">{{ dayjs(record.record_date).format('YYYY-MM-DD HH:mm') }}</p>
          </div>
          <strong class="break-all font-nums">{{ money(record.amount) }}</strong>
        </div>
        <p class="mt-2 break-words text-sm">{{ recordAccount(record) }}</p>
        <p v-if="record.remark" class="mt-2 break-words finance-muted">{{ record.remark }}</p>
        <FileUpload v-if="record.evidence" category="lendings" :ref-id="record.id" :model-value="record.evidence" disabled class="mt-3" />
        <button v-if="record.transaction_id" type="button" class="finance-button is-subtle mt-3" :aria-expanded="selectedRecord?.id === record.id" @click="selectedRecord = selectedRecord?.id === record.id ? null : record">查看关联交易</button>
        <p v-else class="mt-3 finance-muted">未生成关联账本交易</p>
        <section v-if="selectedRecord?.id === record.id" class="lending-transaction mt-3 rounded-(--ledger-control-radius) bg-(--ledger-surface-subtle) p-3" tabindex="-1" aria-label="关联交易详情">
          <p v-if="transaction.isFetching.value" role="status" class="finance-muted">正在加载关联交易…</p>
          <div v-show="transaction.isError.value" role="alert" class="finance-notice is-warning p-3 text-sm">
            <p>{{ transaction.error.value?.message || '关联交易暂不可用，原还款记录仍保留' }}</p>
            <button type="button" class="finance-button is-subtle mt-2" :disabled="transaction.isFetching.value || !transaction.isError.value" :aria-busy="transaction.isFetching.value" @click="retryTransaction">{{ transaction.isFetching.value ? '正在重新加载…' : '重新加载关联交易' }}</button>
          </div>
          <template v-if="transaction.data.value">
            <p class="flex flex-wrap justify-between gap-2 text-sm">{{ transactionType }}<strong class="break-all font-nums">{{ money(transaction.data.value.amount) }}</strong></p>
            <p class="mt-2 break-words finance-muted">{{ transaction.data.value.account?.name || '关联账户' }} · {{ dayjs(transaction.data.value.transaction_date).format('YYYY-MM-DD HH:mm') }}</p>
            <p v-if="transaction.data.value.remark" class="mt-2 break-words text-sm">{{ transaction.data.value.remark }}</p>
            <p v-if="transaction.data.value.spending_amount != null" class="mt-2 finance-muted font-nums">计入消费 {{ money(transaction.data.value.spending_amount) }}</p>
            <FileUpload v-if="transaction.data.value.images" category="transactions" :ref-id="transaction.data.value.id" :model-value="transaction.data.value.images" disabled class="mt-3" />
          </template>
        </section>
      </article>
    </div>
    </section>
    <template #footer><button type="button" class="finance-button" @click="emit('close')">关闭</button></template>
  </AppDialog>
</template>

<style scoped>
.lending-records, .lending-transaction { min-width: 0; overflow-wrap: anywhere; }
.lending-records :is(p, strong) { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.lending-records:focus-visible, .lending-transaction:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; }
</style>
