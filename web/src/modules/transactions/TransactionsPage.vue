<script setup lang="ts">
import {
  uiFinanceCard,
  uiFinanceButton,
  uiFinanceIconButton,
  uiFinanceMuted,
  uiWarningCard,
  uiFinanceDangerButton
} from '@/design-system/uiClasses'
import { ref, onBeforeUnmount, watch, computed, nextTick } from 'vue'
import { Search, Trash2, X, List, ReceiptText, SlidersHorizontal, Pencil, ArrowLeftRight } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import { type Transaction } from '@/modules/transactions/api'
import { useTransactionList } from '@/modules/transactions/useTransactionList'
import { useTransactionUpdateFeedback } from './useTransactionUpdateFeedback'
import { useTransactionDelete } from '@/modules/transactions/useTransactionDelete'
import { groupTransactions } from '@/modules/transactions/groupTransactions'
import { hasSpendingPolicy, transactionDisplayAmount, transactionSpendingNote } from '@/modules/transactions/spending'
import TransactionFiltersDialog from '@/modules/transactions/TransactionFiltersDialog.vue'
import { useTransactionFilterOptions } from '@/modules/transactions/useTransactionFilterOptions'
import FinancePage from '@/design-system/components/FinancePage.vue'
import FinanceListFooter from '@/design-system/components/FinanceListFooter.vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ActionMenu from '@/design-system/components/ActionMenu.vue'
import TransactionDialog from './TransactionDialog.vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import { getCategoryEmoji } from '@/modules/classification'
import { isManagedTransaction } from '@/utils/managedTransaction'
import { clearTransactionFilters, parseTransactionFilters, serializeTransactionFilters, type TransactionListFilters } from './transactionListParams'
import { transactionOrigin } from '@/modules/transactions/drilldown'
import { retryWithFocus } from '@/design-system/retryFocus'
import { continuityName, continuityStyle, prefersReducedMotion, runContinuity } from '@/design-system/continuity'
import { motionTiming } from '@/design-system/motionTiming'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'

dayjs.locale('zh-cn')
const router = useRouter()
const route = useRoute()
const keywordPending = ref(false)
let keywordDebounceTimer: ReturnType<typeof setTimeout> | undefined

const showDialog = ref(false)
const editingId = ref<string | null>(null)
const filterTrigger = ref<HTMLElement | null>(null)
const resultsRegion = ref<HTMLElement | null>(null)
const deleteReturnFocus = ref<HTMLElement | null>(null)
const transitionRowId = ref<string | null>(null)
const dialogSourceId = ref<string | null>(null)
const dialogContinuityName = computed(() => dialogSourceId.value
  ? continuityName('transaction', dialogSourceId.value)
  : undefined)

// Applied filters live in the URL. Dialog edits remain local until Apply.
const showFilter = ref(false)
const parsed = computed(() => {
  try { return { filters: parseTransactionFilters(route.query), error: '' } }
  catch (error) { return { filters: {} as TransactionListFilters, error: (error as Error).message } }
})
const origin = computed(() => transactionOrigin(route.query))
function returnToOrigin() {
  const source = origin.value
  if (source) void router.push({
    ...source.route,
    ...(source.route.path === '/statistics' ? { state: { statisticsReturn: true } } : {}),
  })
}
const filters = computed(() => parsed.value.filters)
const drilldownContinuityName = computed(() => {
  const scoped = origin.value || filters.value.category_id || filters.value.member_id || filters.value.tag_name || filters.value.account_id
  const key = [
    filters.value.member_id || (filters.value.unassigned_member ? 'unassigned' : ''),
    filters.value.category_id || (filters.value.uncategorized ? 'uncategorized' : ''),
    filters.value.tag_name,
    filters.value.account_id,
  ].filter(Boolean).join('-')
  return scoped
    ? continuityName('drilldown', key || 'all')
    : continuityName('page', 'transactions')
})
const searchText = ref(filters.value.keyword || '')
const { state: filterOptions, description: filterDescription, load: loadOptions } = useTransactionFilterOptions(filters)
const activeFilterCount = computed(() => Object.entries(filters.value).filter(([key,value])=>value && key!=='with_summary').length)
function openFilter() {
  if (showFilter.value) return
  showFilter.value = true
  void loadOptions()
}
function closeFilter() {
  showFilter.value = false
}
function captureRows() {
  return new Map(Array.from(resultsRegion.value?.querySelectorAll<HTMLElement>('[data-transaction-id]') ?? [])
    .map(row => [row.dataset.transactionId!, row.getBoundingClientRect()]))
}
const pendingRows = ref<Map<string, DOMRect> | null>(null)
function animateRows(previous: Map<string, DOMRect>) {
  if (!previous.size || prefersReducedMotion()) return
  for (const row of resultsRegion.value?.querySelectorAll<HTMLElement>('[data-transaction-id]') ?? []) {
    const before = previous.get(row.dataset.transactionId!)
    if (!before) continue
    const after = row.getBoundingClientRect()
    if (Math.abs(before.left - after.left) < .5 && Math.abs(before.top - after.top) < .5) continue
    row.animate([
      { transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)` },
      { transform: 'none' },
    ], motionTiming(row, '--ledger-motion-layout')).finished.catch(() => {})
  }
}
async function writeFilters(value:TransactionListFilters, replace=false) {
  const previous = captureRows()
  clearTimeout(keywordDebounceTimer)
  const query={ ...serializeTransactionFilters(value), ...origin.value?.query }
  parseTransactionFilters(query)
  await router[replace?'replace':'push']({path:'/transactions',query})
  if (previous.size) pendingRows.value = previous
}
async function applyFilter(value: TransactionListFilters) {
  await writeFilters(value)
  showFilter.value = false
}
const canClearFilters = computed(() => {
  const retained = clearTransactionFilters(filters.value)
  return Object.keys(filters.value).some(key => !(key in retained))
})
function clearFilters() {
  searchText.value = ''
  // An invalid date/ID combination must not erase a still-unambiguous scope.
  const current: TransactionListFilters = parsed.value.error && route.query.scope === 'statistics'
    ? { scope: 'statistics', type: route.query.type === 'income' ? 'income' : 'expense', with_summary: true }
    : filters.value
  writeFilters(clearTransactionFilters(current))
}
function rowActions(item: Transaction) {
  return [...(!isManagedTransaction(item) ? [{ id: 'edit', label: '编辑', icon: Pencil }] : []), { id: 'delete', label: '删除…', icon: Trash2, danger: true }]
}
const { summary, transactions, loading, loadError, loadMoreError, hasLoaded, loadedQueryKey, total, hasMore, currentQueryKey, canLoadMore, loadTransactions, loadMore, invalidate } =
  useTransactionList(filters, parsed, () => clearTimeout(keywordDebounceTimer), computed(() => keywordPending.value))
watch([transactions, loading, loadError, loadedQueryKey, currentQueryKey], async () => {
  const previous = pendingRows.value
  if (!previous || loading.value || loadError.value || loadedQueryKey.value !== currentQueryKey.value) return
  pendingRows.value = null
  await nextTick()
  animateRows(previous)
}, { flush: 'post' })
const {
  deleteSnapshots, showDeleteModal, deletingId, deleting, preparingDelete, deleteError, deleteBusy, canDelete,
  confirmDelete, refreshDeleteConfirmation, closeDelete, handleDelete,
} = useTransactionDelete()

const groupedTransactions = computed(() => groupTransactions(transactions.value, filters.value.scope))
const updatedRows = useTransactionUpdateFeedback(transactions, currentQueryKey,
  computed(() => !loading.value && !loadError.value && loadedQueryKey.value === currentQueryKey.value))

async function openEdit(transaction: Transaction) {
  if (showDialog.value) return
  if (transaction.debt_operation_id) {
    void router.push({ path: '/reminders', query: { operation_id: transaction.debt_operation_id } })
    return
  }
  if (isManagedTransaction(transaction)) return
  dialogSourceId.value = transaction.id
  transitionRowId.value = transaction.id
  editingId.value = transaction.id
  await nextTick()
  await runContinuity(async () => {
    transitionRowId.value = null
    showDialog.value = true
    await nextTick()
  })
}

async function setTransactionDialogVisible(visible: boolean) {
  if (showDialog.value === visible) return
  if (visible) {
    await runContinuity(async () => {
      showDialog.value = true
      await nextTick()
    })
    return
  }
  const source = dialogSourceId.value
  await runContinuity(async () => {
    showDialog.value = false
    transitionRowId.value = source
    await nextTick()
  })
  transitionRowId.value = null
  dialogSourceId.value = null
}

function openDelete(id: string) {
  deleteReturnFocus.value = document.activeElement instanceof HTMLElement ? document.activeElement : null
  void confirmDelete(id)
}

async function submitDelete() {
  if (!canDelete.value) return
  const trigger = deleteReturnFocus.value
  deleteReturnFocus.value = resultsRegion.value
  await handleDelete()
  if (showDeleteModal.value) deleteReturnFocus.value = trigger
}

function formatTime(date: string) {
  return dayjs(date).format('HH:mm')
}

function formatMoney(value: number | null) {
  if (value === null) return '待确认'
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

watch(() => route.query, () => {
  clearTimeout(keywordDebounceTimer)
  keywordPending.value=false
  searchText.value=filters.value.keyword || ''
}, {immediate:true})
watch(searchText, value => {
  clearTimeout(keywordDebounceTimer)
  if (parsed.value.error) return
  if (value === (filters.value.keyword || '')) { keywordPending.value=false;return }
  keywordPending.value=true
  invalidate()
  keywordDebounceTimer=setTimeout(()=>writeFilters({...filters.value,keyword:value},true),300)
})

onBeforeUnmount(() => {
  invalidate()
  clearTimeout(keywordDebounceTimer)
})
</script>

<template>
    <FinancePage title="账单明细" :context="hasLoaded ? `${total} 条记录` : '尚未加载'" :icon="List" tone="orange" class="transactions-page" :back-label="origin?.label" :continuity-name="drilldownContinuityName" @back="returnToOrigin">
    <template #actions>
      <div class="transaction-toolbar">
        <div class="transaction-search"><Search :size="16" aria-hidden="true" /><input v-model="searchText" type="search" aria-label="搜索" placeholder="搜索" @keydown.esc="searchText = ''" /><button v-if="searchText" class="transaction-clear" aria-label="清除搜索" @click="searchText = ''"><X :size="16" /></button></div>
        <button ref="filterTrigger" class="finance-button transaction-filter" aria-label="筛选明细" :aria-expanded="showFilter" aria-haspopup="dialog" @click="openFilter"><SlidersHorizontal :size="17" aria-hidden="true" /><span>筛选</span><i v-if="activeFilterCount" class="transaction-filter-count" aria-hidden="true">{{ activeFilterCount }}</i></button>
      </div>
    </template>
    <div v-if="parsed.error" role="alert" :class="uiFinanceCard"><p>{{ parsed.error }}</p><button :class="uiFinanceButton" @click="clearFilters">清除无效筛选</button></div>
    <Transition name="filter-summary"><div v-if="activeFilterCount" class="transaction-filter-summary"><span>{{ filterDescription }}</span><button v-if="canClearFilters" :class="uiFinanceIconButton" aria-label="清除筛选" @click="clearFilters"><X :size="16" /></button></div></Transition>
    <details v-if="filters.scope === 'statistics'" :class="uiFinanceMuted">
      <summary class="cursor-pointer py-3">消费统计口径</summary>
      <p>不含借贷本金、分期本金和系统调整；新付款按已确认口径展示计入消费金额，历史记录保持原口径。</p>
    </details>
    <p v-if="summary && loadedQueryKey === currentQueryKey && !loadError" :class="uiFinanceCard" aria-label="筛选总额">筛选合计 · 收入 {{ formatMoney(summary.income) }} · 支出 {{ formatMoney(summary.expense) }} · 结余 {{ formatMoney(summary.net) }}</p>
    <div v-if="loadError" role="alert" :class="uiWarningCard">
      <p>{{ loadError }}</p><p v-if="hasLoaded" class="mt-1">{{ loadedQueryKey !== currentQueryKey ? '以下为上次成功加载的结果，尚未更新到当前筛选条件。' : '以下为上次成功加载的结果，尚未完成本次更新。' }}</p><button class="finance-button is-subtle mt-3" :disabled="loading" @click="retryWithFocus($event, loadTransactions, () => resultsRegion)">重新加载交易</button>
    </div>
    <p v-else-if="loading" role="status" :class="uiFinanceMuted">{{ hasLoaded ? '正在更新，以下暂时保留已加载的记录…' : '交易加载中…' }}</p>
    <div ref="resultsRegion" tabindex="-1" role="region" aria-label="明细结果" :aria-busy="loading">
    <section v-if="hasLoaded && transactions.length === 0 && !loading && !loadError" class="finance-card finance-empty"><h2>{{ activeFilterCount || filters.keyword ? '没有符合条件的明细' : '暂无交易记录' }}</h2><p v-if="activeFilterCount || filters.keyword">调整筛选条件或搜索词后再试。</p></section>
    <div v-else class="transaction-groups">
      <section v-for="group in groupedTransactions" :key="group.date" class="finance-card transaction-day">
        <div class="transaction-day-head"><div><strong>{{ group.dayLabel }}</strong><span>{{ group.weekLabel }}</span></div><div class="transaction-day-sum" :title="filters.scope === 'statistics' ? '当前已加载消费统计记录的小计，完整合计见筛选总额' : '当前已加载记录的现金收支小计，含借贷往来；不同于排除借贷本金的月度消费统计'"><span v-if="group.totalIncome > 0">收入 {{ formatMoney(group.totalIncome) }}</span><span v-if="group.totalExpense > 0">支出 {{ formatMoney(group.totalExpense) }}</span><span v-if="group.spendingUnavailable">部分消费金额待确认</span><span v-else-if="!group.totalIncome && !group.totalExpense">{{ group.items.every(item => item.type === 'transfer') ? '转账不计收支' : '已加载消费为 0.00' }}</span><span v-else>· 已加载小计</span></div></div>
        <div v-for="item in group.items" :key="item.id" class="transaction-row group" :data-transaction-id="item.id" :class="{ 'is-updated': updatedRows.has(item.id) }" :style="continuityStyle(item.id === transitionRowId ? continuityName('transaction', item.id) : undefined)">
          <button type="button" class="transaction-open" :disabled="isManagedTransaction(item) && !item.debt_operation_id" :aria-label="`${item.debt_operation_id ? '查看关联凭证' : '查看交易'} ${item.remark || item.category?.name || item.id}`" @click="($event.currentTarget as HTMLElement).focus({ preventScroll: true }); openEdit(item)">
            <span class="transaction-icon" :class="{ 'is-transfer': item.type === 'transfer' }" aria-hidden="true"><ArrowLeftRight v-if="item.type === 'transfer'" :size="18" /><DynamicIcon v-else :icon="getCategoryEmoji(item.category?.name || '', item.category?.icon || '')" :size="19" /></span>
            <span class="transaction-copy"><strong>{{ item.type === 'transfer' ? '转账' : (item.category?.name || '未分类') }}</strong><span v-if="item.remark" class="transaction-remark" :title="item.remark">{{ item.remark }}</span></span>
          </button>
          <div class="transaction-value"><small v-if="hasSpendingPolicy(item)" :class="uiFinanceMuted">{{ filters.scope === 'statistics' ? '计入消费' : '实际付款' }}</small><span class="transaction-amount font-nums" :class="item.type">{{ item.type === 'income' ? '+' : item.type === 'expense' ? '−' : '' }}{{ formatMoney(transactionDisplayAmount(item, filters.scope)) }}</span></div>
          <div class="transaction-metadata"><small>{{ formatTime(item.transaction_date) }} · {{ item.account?.name || '账户' }}<template v-if="item.type === 'transfer'"> → {{ item.to_account?.name || '转入账户' }}</template></small><small v-if="hasSpendingPolicy(item)">{{ transactionSpendingNote(item, filters.scope) }}</small></div>
          <div class="transaction-end">
            <button v-if="item.debt_operation_id" class="finance-icon-button transaction-receipt" :aria-label="`查看分期凭证 ${item.remark || item.id}`" @click="($event.currentTarget as HTMLElement).focus({ preventScroll: true }); openEdit(item)"><ReceiptText :size="17" /></button>
            <ActionMenu v-else :label="`交易操作 ${item.remark || item.category?.name || item.id}`" :actions="rowActions(item)" @action="$event === 'edit' ? openEdit(item) : openDelete(item.id)" />
          </div>
        </div>
      </section>
    </div>
    </div>
    <FinanceListFooter v-if="transactions.length > 0 && canLoadMore" label="明细列表加载"
      :count="transactions.length" :has-more="hasMore" :loading="loading" :error="loadMoreError"
      more-label="点击加载更多" @more="loadMore" />
    <TransactionDialog :visible="showDialog" :edit-id="editingId" :continuity-name="dialogContinuityName" @update:visible="setTransactionDialogVisible" />
    <TransactionFiltersDialog v-if="showFilter" :filters="filters" :keyword="searchText" :options="filterOptions"
      :return-focus="filterTrigger" @close="closeFilter" @apply="applyFilter" @retry-options="loadOptions" />
    <AppDialog v-if="showDeleteModal && deletingId" title="确认删除" :busy="deleteBusy" :return-focus="deleteReturnFocus" :fallback-focus="resultsRegion" @close="closeDelete">
      <p :class="uiFinanceMuted">请核对以下交易；删除后无法恢复。</p>
      <p v-if="preparingDelete" role="status" :class="uiFinanceMuted">正在读取待确认的交易…</p>
      <ul v-if="deleteSnapshots.length" class="transaction-delete-review">
        <li v-for="item in deleteSnapshots" :key="item.id">
          <strong>{{ item.remark || item.category?.name || (item.type === 'transfer' ? '转账' : '未分类') }} · {{ item.type === 'income' ? '收入' : item.type === 'expense' ? '支出' : '转账' }} {{ formatMoney(item.amount) }}</strong>
          <span>{{ dayjs(item.transaction_date).format('YYYY-MM-DD HH:mm') }} · {{ item.account?.name || '账户' }}<template v-if="item.to_account"> → {{ item.to_account.name }}</template></span>
        </li>
      </ul>
      <div v-if="deleteError" role="alert" :class="uiWarningCard">
        <p>{{ deleteError }}</p><button :class="uiFinanceButton" :disabled="deleteBusy" @click="refreshDeleteConfirmation">刷新交易并重新核对</button>
      </div>
      <template #footer><button :class="uiFinanceButton" :disabled="deleteBusy" @click="closeDelete">取消</button><button :aria-busy="deleting" :class="uiFinanceDangerButton" :disabled="!canDelete" @click="submitDelete">{{ deleting ? '删除中…' : '确认删除' }}</button></template>
    </AppDialog>
  </FinancePage>
</template>

<style scoped>
.filter-summary-enter-active { transition: opacity var(--ledger-motion-selection) var(--ledger-ease-standard); }
.filter-summary-leave-active { transition: opacity var(--ledger-motion-overlay-exit) var(--ledger-ease-standard); pointer-events: none; }
.filter-summary-enter-from,.filter-summary-leave-to { opacity: 0; }
.transaction-row { transition: background-color var(--ledger-motion-selection) var(--ledger-ease-standard); }
.transaction-row.is-updated { background: var(--ledger-selection); }
.transaction-toolbar { display: flex; align-items: center; gap: 8px; }
.transaction-delete-review { display: grid; gap: 12px; max-height: 50vh; overflow-y: auto; margin: 16px 0; }
.transaction-delete-review li { display: grid; gap: 4px; overflow-wrap: anywhere; }
.transaction-delete-review li span { color: var(--fp-secondary); font-size: 12px; }
.transaction-search { display: flex; align-items: center; min-width: 0; width: 208px; height: 44px; gap: 7px; padding: 0 12px; border: 1px solid transparent; border-radius: 13px; background: var(--fp-surface); color: var(--fp-secondary); }
.transaction-search:focus-within { border-color: var(--fp-blue); box-shadow: 0 0 0 3px var(--fp-blue-soft); }
.transaction-search > svg { flex: none; }
.transaction-search input { min-width: 0; width: 100%; background: transparent; color: var(--fp-ink); font-size: 13px; outline: none; }
.transaction-search input:focus-visible { outline: none; }
.transaction-search input::-webkit-search-cancel-button { appearance: none; }
.transaction-clear { display: grid; place-items: center; flex: none; width: 44px; height: 44px; margin-right: -12px; border-radius: 12px; }
.transaction-filter { position: relative; white-space: nowrap; }
.transaction-filter-count { display: grid; place-items: center; min-width: 17px; height: 17px; border-radius: 50%; background: var(--ledger-action); color: var(--ledger-text-on-action); font-size: 10px; font-style: normal; }
.transaction-filter-summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 10px; border-radius: 12px; background: var(--fp-blue-soft); color: var(--fp-blue); font-size: 12px; overflow-wrap: anywhere; }
.transaction-groups { display: grid; grid-template-columns: minmax(0,1fr); gap: 16px; }
.transaction-day { min-width: 0; }
.transaction-day-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 5px 12px; padding: 12px 16px; border-bottom: 1px solid var(--fp-line); font-size: 12px; }
.transaction-day-head strong { font-weight: 550; margin-right: 8px; }
.transaction-day-head span { color: var(--fp-secondary); }
.transaction-day-sum { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 5px; font-size: 11px; }
.transaction-row { display: grid; grid-template-columns: minmax(0,1fr) auto 44px; align-items: center; gap: 4px 12px; padding: 10px 14px; min-height: 76px; }
.transaction-row + .transaction-row { border-top: 1px solid var(--fp-line); }
.transaction-open { display: flex; flex: 1; min-width: 0; min-height: var(--ledger-control-height); align-items: center; gap: 12px; border-radius: var(--ledger-control-radius); text-align: left; }
.transaction-open:disabled { opacity: 1; }
.transaction-icon { display: grid; place-items: center; width: 39px; height: 39px; flex: none; border-radius: 13px; background: var(--fp-soft); color: var(--fp-secondary); }
.transaction-icon.is-transfer { background: var(--fp-blue-soft); color: var(--fp-blue); }
.transaction-copy { min-width: 0; flex: 1; display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 7px; }
.transaction-copy strong { font-size: 14px; font-weight: 550; overflow-wrap: anywhere; }
.transaction-remark { max-width: 180px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fp-secondary); font-size: 12px; }
.transaction-metadata { grid-column: 1 / -1; grid-row: 2; display: grid; min-width: 0; padding-left: 51px; color: var(--fp-secondary); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.transaction-value { grid-column: 2; grid-row: 1; display: grid; min-width: 0; max-width: min(42vw,24ch); text-align: right; }
.transaction-end { grid-column: 3; grid-row: 1; display: flex; justify-content: flex-end; align-items: center; }
.transaction-amount { min-width: 0; font-size: 14px; font-weight: 550; overflow-wrap: anywhere; }
.transaction-amount.expense { color: var(--fp-red); }
.transaction-amount.income { color: var(--fp-green); }
.transaction-amount.transfer { color: var(--ledger-transfer); }
.transaction-receipt { color: var(--fp-blue); }
@media (max-width:767px) {
  .transactions-page :deep(.finance-head-actions) { flex: 1 0 100%; width: 100%; }
  .transaction-toolbar { width: 100%; }
  .transaction-search { flex: 1; width: auto; }
  .transaction-filter span { display: none; }
  .transaction-filter { width: 44px; padding: 0; }
  .transaction-filter-count { position: absolute; top: -3px; right: -3px; }
  .transaction-row { gap: 4px 8px; padding: 10px 12px; }
  .transaction-open { gap: 10px; }
  .transaction-copy { display: block; }
  .transaction-remark { display: block; max-width: 100%; margin-top: 3px; }
  .transaction-metadata { padding-left: 49px; }
}
@media (max-width:360px) { .transaction-icon { width: 30px; height: 30px; } .transaction-open { gap: 7px; } .transaction-row { padding: 10px; gap: 4px 6px; } .transaction-metadata { padding-left: 37px; } }
</style>
