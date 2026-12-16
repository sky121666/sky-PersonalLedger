<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, computed, watch, defineAsyncComponent, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { RefreshCw, Eye, EyeOff, SlidersHorizontal, Plus, Undo2, Ellipsis } from '@lucide/vue'
import { TransactionDialog, type Transaction } from '@/modules/transactions'
import { isManagedTransaction } from '@/utils/managedTransaction'
import { toast } from '@/composables/useToast'
import { createRequestGeneration } from '@/utils/requestGeneration'
import { useQueryIdentity } from '@/platform/query'
import { retryWithFocus } from '@/design-system/retryFocus'
import { continuityName, continuityStyle, runContinuity } from '@/design-system/continuity'
import dayjs from 'dayjs'
import HomeWidget from './home/HomeWidget.vue'
import { createHomeReadModels, getTransactionPresentation } from './home/readModels'
import { getColumnCount } from './home/layout'
import WidgetGrid from './home/WidgetGrid.vue'
import { useWorkspacePreferencesStore } from './workspacePreferences'
import type { SpendingView } from './home/spending'
import { useHomeOverview } from './useHomeOverview'
import { useHomeDateTransactions } from './useHomeDateTransactions'
import { type WidgetKind, type WidgetSize } from './home/model'
import { addHomeDisplayWidget, moveHomeDisplayWidget, restoreDisplayWidget } from './home/display'
const WidgetGallery = defineAsyncComponent(() => import('./home/WidgetGallery.vue'))
const HomeDisplayEditor = defineAsyncComponent(() => import('./home/HomeDisplayEditor.vue'))

const router = useRouter()
const route = useRoute()
const refreshRequests = createRequestGeneration()

const showAmount = ref(true)
const homeContent = ref<HTMLElement | null>(null)
const dateContent = ref<HTMLElement | null>(null)
const viewMode = ref<'list' | 'calendar'>('list')
const selectedDate = ref(dayjs().format('YYYY-MM-DD'))
const calendarRef = ref<{ loadData: () => Promise<'success' | 'failed' | 'stale'> } | null>(null)

const preferences = useWorkspacePreferencesStore()
const identity = useQueryIdentity()
const homeLayout = computed(() => preferences.home)
const optionalSources = computed(() => {
  const widgets = homeLayout.value.widgets
  const enabled = (kind: WidgetKind) => widgets.some(widget => widget.kind === kind)
  return {
    inventory: enabled('inventory'), lending: enabled('lending'), family: enabled('family'), ai: enabled('ai'),
    budgetDetails: widgets.some(widget => widget.kind === 'budget' && widget.sizes[preferences.viewport] === 'large'),
    accountIds: widgets.filter(widget => widget.kind === 'account' && widget.sizes[preferences.viewport] === 'medium').map(widget => widget.config.accountId),
  }
})
const preferredSpendingView = computed<SpendingView>(() =>
  !preferences.usesCustomHome && preferences.homePreset === 'transactions' ? 'week' : 'categories',
)
const spendingView = ref<SpendingView>(preferredSpendingView.value)
watch(preferredSpendingView, view => { spendingView.value = view }, { flush: 'sync' })
const homeData = useHomeOverview({
  optional: () => optionalSources.value,
  spendingView: () => showAmount.value && homeLayout.value.widgets.some(w => w.kind === 'spending') ? spendingView.value : undefined,
})
const loading = homeData.loading
const loadFailures = homeData.failures
const accountData = computed(() => homeData.accounts.value.data)
const overview = computed(() => homeData.overview.value.data)
const recentTransactions = computed(() => homeData.recentTransactions.value.data ?? [])
const debtSummary = computed(() => homeData.debt.value.data)
const budgetSummary = computed(() => homeData.budget.value.data)
const lendingSummary = computed(() => homeData.lending.value.data)
const familySummary = computed(() => homeData.family.value.data)
const latestAIReport = computed(() => homeData.ai.value.data?.[0] ?? null)
const dateData = useHomeDateTransactions(selectedDate, () =>
  homeLayout.value.widgets.some(widget => widget.kind === 'calendar') || viewMode.value === 'calendar',
)
const dateTransactions = dateData.transactions
const dateTransactionsTotal = dateData.total
const dateTransactionsLoading = dateData.loading
const dateTransactionsFailed = dateData.failed
const loadDateTransactions = dateData.load
const loadMoreDateTransactions = dateData.loadMore
watch(identity, () => {
  refreshRequests.begin()
  spendingView.value = preferredSpendingView.value
  showDialog.value = false; showGallery.value = false; showDisplayEditor.value = false
}, { flush: 'sync' })
const showGallery = ref(false)
const showDisplayEditor = ref(false)
const rememberedDisplay = computed(() => preferences.displayMemory)
const galleryReturnFocus = ref<HTMLElement | null>(null)
const configuringAccount = ref<string | undefined>()
const editingError = ref('')
const canUndo = computed(() => preferences.undoStack.length > 0)
function startEditing(event?: Event) {
  if (!preferences.ready) return toast.error('请先重试加载界面偏好')
  if (event?.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
  if (!preferences.editing) {
    preferences.beginEdit(); editingError.value = ''
  }
  preferences.setViewport(widgetViewport.value)
  showDisplayEditor.value = true
}
function focusDisplayEntry(origin: 'appearance' | null) {
  if (origin === 'appearance') {
    const back = router.options.history.state.back
    if (typeof back === 'string' && router.resolve(back).path === '/appearance') router.back()
    else void router.replace({ path: '/appearance', query: { focus: 'home-display' } })
  } else void nextTick(() => document.querySelector<HTMLElement>('[aria-label="首页卡片"]')?.focus())
}
function cancelEditing() {
  const origin = preferences.homeEditOrigin
  preferences.cancelEdit(); editingError.value = ''; showGallery.value = false; showDisplayEditor.value = false
  focusDisplayEntry(origin)
}
function editOnCanvas() {
  showDisplayEditor.value = false
  void nextTick(() => document.querySelector<HTMLElement>('[aria-label="返回首页卡片"]')?.focus())
}
function hideDisplayWidget(id: string) { preferences.removeWidget(id) }
function showDisplayWidget(id: string, size?: WidgetSize) {
  if (rememberedDisplay.value?.widgets.some(widget => widget.id === id)) {
    const restored = restoreDisplayWidget(homeLayout.value, rememberedDisplay.value, id)
    if (size) restored.widgets.find(widget => widget.id === id)!.sizes[widgetViewport.value] = size
    preferences.replaceDraft(restored)
  } else preferences.addWidget(id as WidgetKind, {}, size)
}
function addDisplayWidget(kind: WidgetKind, accountId?: string) {
  preferences.replaceDraft(addHomeDisplayWidget(homeLayout.value, rememberedDisplay.value, widgetViewport.value, kind, accountId))
}
function moveDisplayWidget(id: string, offset: number) {
  preferences.replaceDraft(moveHomeDisplayWidget(homeLayout.value, widgetViewport.value, id, offset))
}
function configureDisplayAccount(id: string, accountId: string) {
  preferences.configureAccount(id, accountId)
}
function restoreDisplayDefaults() { preferences.restoreDefault() }
async function finishEditing() {
  const origin = preferences.homeEditOrigin
  const result = await preferences.commitEdit()
  if (result.status === 'conflict' && preferences.homeIssue) { editingError.value = preferences.homeIssue === 'unsupported' ? '首页布局来自更高版本，原配置已保留，当前草稿不能保存。' : '首页布局已损坏，请从更多恢复两端默认布局后完成。'; return }
  editingError.value = result.status === 'conflict' ? '布局已在其他标签更新或版本不兼容，草稿已保留。' : result.status === 'failed' ? '布局保存失败，草稿已保留，请重试。' : ''
  if (result.status === 'saved') { showDisplayEditor.value = false; focusDisplayEntry(origin) }
}
function reloadLatestHome() { if (preferences.reloadHome()) { editingError.value = '' } else toast.error('无法载入最新布局，当前草稿已保留') }
function openGallery(id?: string) {
  configuringAccount.value = id
  galleryReturnFocus.value = id
    ? Array.from(widgetGrid.value?.element?.querySelectorAll<HTMLElement>('[data-widget-id]') ?? []).find(el => el.dataset.widgetId === id)?.querySelector<HTMLElement>('.widget-menu-trigger') ?? null
    : document.querySelector<HTMLElement>('[aria-label="添加小组件"]')
  showGallery.value = true
}
function closeGallery(target: HTMLElement | null = galleryReturnFocus.value, reveal = false) {
  showGallery.value = false
  void nextTick(() => {
    const destination = target?.isConnected ? target : document.querySelector<HTMLElement>('[aria-label="添加小组件"]')
    if (reveal) destination?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    destination?.focus({ preventScroll: true })
  })
}
function addWidget(kind: WidgetKind, size: WidgetSize, accountId?: string) {
  const existing = homeLayout.value.widgets.find(w => w.kind === kind && (w.kind !== 'account' || w.config.accountId === accountId))
  if (existing) {
    const target = Array.from(widgetGrid.value?.element?.querySelectorAll<HTMLElement>('[data-widget-id]') ?? []).find(el => el.dataset.widgetId === existing.id)?.querySelector<HTMLElement>('.widget-drag-handle') ?? null
    closeGallery(target, true)
    return
  }
  try {
    if (configuringAccount.value && kind === 'account' && accountId) { configureDisplayAccount(configuringAccount.value, accountId); closeGallery(); configuringAccount.value = undefined }
    else {
      const hidden = rememberedDisplay.value?.widgets.find(widget => widget.kind === kind && (widget.kind !== 'account' || widget.config.accountId === accountId))
      if (hidden) showDisplayWidget(hidden.id, size)
      else preferences.addWidget(kind, { accountId }, size)
    }
  } catch { toast.error('组件配置无效，请检查账户是否重复') }
}
const widgetColumns = ref<4 | 2 | 1>(4)
const previewGridWidth = ref(928)
const widgetViewport = ref<'desktop' | 'mobile'>(typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches ? 'mobile' : 'desktop')
const widgetGrid = ref<{ element: HTMLElement | null; cancelDrag: () => void } | null>(null)
let widgetGridObserver: ResizeObserver | null = null
let widgetResizeFrame: number | null = null
let observedWidgetWidth = -1

// Dialog states
const showDialog = ref(false)
const editingId = ref<string | null>(null)
const transitionWidgetId = ref<string | null>(null)
const transitionRowId = ref<string | null>(null)
const transitionSource = ref<'date' | 'widget' | null>(null)
const dialogSourceId = ref<string | null>(null)
const dialogContinuityName = computed(() => dialogSourceId.value
  ? continuityName('transaction', dialogSourceId.value)
  : undefined)

// Computed
const currentMonth = computed(() => dayjs(homeData.month.value).format('YYYY年M月'))
const isToday = computed(() => selectedDate.value === dayjs().format('YYYY-MM-DD'))
const homeReadModels = computed(() => createHomeReadModels({
  accounts: accountData.value, overview: overview.value, budget: budgetSummary.value, debt: debtSummary.value,
  lending: lendingSummary.value, family: familySummary.value, aiReport: latestAIReport.value,
  recentTransactions: recentTransactions.value, showAmounts: showAmount.value, failures: loadFailures.value,
  budgetDetails: homeData.budgetDetails.value, accountTransactions: homeData.accountTransactions.value,
  resources: {
    accounts: homeData.accounts.value, overview: homeData.overview.value, budget: homeData.budget.value,
    debt: homeData.debt.value, recentTransactions: homeData.recentTransactions.value,
    inventory: homeData.inventory.value, lending: homeData.lending.value, family: homeData.family.value, ai: homeData.ai.value,
  },
}))
const transactionTypes = { income: '收入', expense: '支出', transfer: '转账' }
const dateTransactionItems = computed(() => dateTransactions.value.map(transaction => ({
  transaction, presentation: getTransactionPresentation(transaction, showAmount.value),
})))




onMounted(() => {
  updateWidgetColumns()
  if (typeof ResizeObserver !== 'undefined' && widgetGrid.value?.element) {
    widgetGridObserver = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width
      if (width === undefined || width === observedWidgetWidth) return
      observedWidgetWidth = width
      if (widgetResizeFrame !== null) return
      widgetResizeFrame = window.requestAnimationFrame(() => {
        widgetResizeFrame = null
        updateWidgetColumns()
      })
    })
    widgetGridObserver.observe(widgetGrid.value.element)
  }
  if (typeof window !== 'undefined') window.addEventListener('resize', updateWidgetColumns)
})

onBeforeUnmount(() => {
  widgetGridObserver?.disconnect()
  if (widgetResizeFrame !== null) window.cancelAnimationFrame(widgetResizeFrame)
  if (typeof window !== 'undefined') window.removeEventListener('resize', updateWidgetColumns)
})

function updateWidgetColumns() {
  if (typeof window === 'undefined') return
  const width = widgetGrid.value?.element?.clientWidth ?? (window.innerWidth - 32)
  previewGridWidth.value = width
  const next = window.matchMedia('(max-width: 767px)').matches ? 'mobile' : 'desktop'
  widgetColumns.value = next === 'mobile' ? 1 : getColumnCount(width)
  if (next !== widgetViewport.value) widgetGrid.value?.cancelDrag()
  widgetViewport.value = next
  preferences.setViewport(next)
}

async function loadData(): Promise<'success' | 'partial' | 'failed' | 'stale'> {
  const result = await homeData.load()
  if (result === 'failed') toast.error('部分核心数据加载失败，请重试')
  return result
}

async function refresh() {
  const generation = refreshRequests.begin()
  const owner = JSON.stringify(identity.value)
  const refreshDate = selectedDate.value
  const refreshCalendar = viewMode.value === 'calendar' || homeLayout.value.widgets.some(widget => widget.kind === 'calendar')
  const result = await loadData()
  if (
    result === 'stale' || !refreshRequests.isLatest(generation) || owner !== JSON.stringify(identity.value)
    || (refreshCalendar && selectedDate.value !== refreshDate)
  ) return
  const [dateResult, calendarResult] = refreshCalendar
    ? await Promise.all([loadDateTransactions(refreshDate), calendarRef.value?.loadData() ?? Promise.resolve('success')])
    : ['success', 'success']
  if (
    !refreshRequests.isLatest(generation) || dateResult === 'stale' || owner !== JSON.stringify(identity.value)
    || (refreshCalendar && selectedDate.value !== refreshDate)
  ) return
  if (dateResult === 'failed') toast.error('所选日期交易刷新失败，请重试')
  else if (calendarResult === 'failed') toast.error('日历金额刷新失败，请重试')
  else if (calendarResult === 'stale') return
  else if (result === 'success') toast.success('刷新成功')
  else if (result === 'partial') toast.warning('核心数据已刷新，部分辅助数据加载失败')
}

function handleDateSelect(date: string) {
  viewMode.value = 'calendar'
  refreshRequests.begin()
  selectedDate.value = date
}

function formatMoney(value: number | undefined) {
  if (value === undefined) return '—'
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}



function setCalendarRef(kind: WidgetKind, instance: unknown) { if (kind === 'calendar') calendarRef.value = instance as typeof calendarRef.value }

async function handleWidgetNavigate(kind: string, accountId?: string, widgetId?: string) {
  const routes: Record<string, string | { path: string; query?: Record<string, string> }> = {
    netAssets: '/accounts', monthlyFlow: '/statistics', spending: '/statistics', budget: '/budgets',
    reminders: { path: '/reminders', query: { view: 'reminders' } }, transactions: '/transactions',
    accounts: '/accounts', account: accountId ? `/account-logs/${accountId}` : '/accounts',
    inventory: '/inventory', calendar: '/transactions', lending: '/lendings', family: '/family', ai: '/ai',
  }
  const destination = routes[kind] ?? '/'
  if (!widgetId) {
    await router.push(destination)
    return
  }
  transitionWidgetId.value = widgetId
  try {
    await nextTick()
    await runContinuity(async () => {
      await router.push(destination)
      await nextTick()
    })
  } finally {
    transitionWidgetId.value = null
  }
}




function addTransaction() {
  transitionRowId.value = null
  transitionSource.value = null
  dialogSourceId.value = null
  editingId.value = null
  showDialog.value = true
}

async function editTransaction(transaction: Transaction, source: 'date' | 'widget' = 'widget') {
  if (showDialog.value || isManagedTransaction(transaction)) return
  transitionSource.value = source
  transitionRowId.value = transaction.id
  dialogSourceId.value = transaction.id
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
  const sourceKind = transitionSource.value
  await runContinuity(async () => {
    showDialog.value = false
    transitionRowId.value = source
    transitionSource.value = sourceKind
    await nextTick()
  })
  transitionRowId.value = null
  transitionSource.value = null
  dialogSourceId.value = null
}

onBeforeUnmount(() => {
  refreshRequests.begin()
})

// Appearance links to this editor rather than maintaining another home draft.
// Consume the request so refresh/back cannot reopen a dismissed editor.
watch([() => route.query.edit, () => preferences.ready], ([edit, ready]) => {
  if (!ready || route.path !== '/' || edit !== 'display') return
  const fromAppearance = route.query.from === 'appearance'
  const query = { ...route.query }
  delete query.edit
  delete query.from
  void router.replace({ path: '/', query, hash: route.hash })
  startEditing()
  if (fromAppearance) preferences.setHomeEditOrigin('appearance')
}, { immediate: true, flush: 'post' })

defineExpose({ formatMoney, handleDateSelect, loadMoreDateTransactions, addTransaction, editTransaction, isToday })

</script>

<template>
  <div class="home-page min-h-full pb-24 md:pb-8">
    <div ref="homeContent" tabindex="-1" role="region" aria-label="首页概况" class="home-content max-w-5xl mx-auto px-4 md:px-8">
      <div class="home-heading">
        <h1 class="home-heading-title"><span class="sr-only">首页 · </span><time :datetime="homeData.month.value">{{ currentMonth }}</time></h1>
        <div class="home-heading-actions">
          <button v-show="!preferences.editing" type="button" class="home-edit-trigger" aria-label="首页卡片" title="首页卡片" :disabled="!preferences.ready" @click="startEditing"><SlidersHorizontal :size="17" aria-hidden="true" /><span>首页卡片</span></button>
          <button type="button" class="home-icon-action" :aria-label="showAmount ? '隐藏首页金额' : '显示首页金额'" :title="showAmount ? '隐藏金额' : '显示金额'" @click="showAmount = !showAmount"><component :is="showAmount ? Eye : EyeOff" :size="19" aria-hidden="true" /></button>
          <button type="button" class="home-icon-action" aria-label="刷新首页数据" title="刷新" :disabled="loading" :aria-busy="loading" @click="refresh"><RefreshCw :size="18" aria-hidden="true" :class="{ 'ledger-loading-spinner': loading }" /></button>
        </div>
      </div>
      <p v-if="!homeData.ownerReady.value" role="status" class="text-sm text-secondary">正在确认当前会话，首页数据尚未加载。</p>
      <div v-if="loadFailures.length" role="alert" class="finance-notice is-warning p-4 text-sm">
        {{ loadFailures.join('、') }}加载失败；对应数据为上次成功结果或尚未加载。
        <button type="button" class="finance-button is-subtle" :disabled="loading" @click="retryWithFocus($event, refresh, () => homeContent)">重试</button>
      </div>
      <div v-if="preferences.editing && !showDisplayEditor" class="widget-editor-toolbar" role="toolbar" aria-label="首页布局编辑">
        <button type="button" class="widget-display-trigger" aria-label="返回首页卡片" title="返回首页卡片" @click="startEditing"><SlidersHorizontal :size="17" aria-hidden="true" /><span>首页卡片</span></button>
        <button type="button" class="widget-add-trigger" aria-label="添加小组件" @click="openGallery()"><Plus :size="18" aria-hidden="true" /><span>添加小组件</span></button>
        <button type="button" class="widget-toolbar-icon" aria-label="撤销布局操作" title="撤销" :disabled="!canUndo" @click="preferences.undoEdit()"><Undo2 :size="18" aria-hidden="true" /></button>
        <details><summary aria-label="更多布局操作" title="更多"><Ellipsis :size="18" aria-hidden="true" /></summary><button type="button" @click="restoreDisplayDefaults">恢复桌面与手机默认布局</button></details>
        <span class="widget-toolbar-spacer" />
        <button type="button" aria-label="取消编辑" @click="cancelEditing">取消</button>
        <button type="button" class="widget-primary" aria-label="完成编辑" @click="finishEditing">完成</button>
      </div>
      <div v-if="editingError && !showDisplayEditor" role="alert" class="finance-notice is-error p-4">{{ editingError }}<button type="button" class="finance-button is-subtle" @click="reloadLatestHome">载入最新布局（放弃当前草稿）</button><button type="button" class="finance-button is-subtle" @click="finishEditing">重试保存</button></div>
      <p v-if="!homeLayout.widgets.length" class="widget-empty">首页还没有小组件。{{ preferences.editing ? '添加小组件，或从更多恢复默认布局。' : '点击“首页卡片”开始添加。' }}</p>
      <WidgetGrid :account-names="Object.fromEntries((accountData?.list ?? []).map(account => [account.id, account.name]))" ref="widgetGrid" :layout="homeLayout" :viewport="widgetViewport" :columns="widgetColumns" :editing="preferences.editing && !showDisplayEditor" :content-revision="homeReadModels" @move="preferences.moveWidget" @resize="preferences.resizeWidget" @remove="hideDisplayWidget" @configure="openGallery">
        <template #default="{ widget }"><HomeWidget :ref="component => setCalendarRef(widget.kind, component)" :show-amounts="showAmount" :instance="widget" :month="homeData.month.value" :read-models="homeReadModels" :spending="homeData.spending.value" @spending-view="spendingView = $event" :viewport="widgetViewport" :active-transition="transitionWidgetId === widget.id" :transition-transaction-id="transitionSource === 'widget' ? transitionRowId ?? undefined : undefined" @navigate="handleWidgetNavigate" @select-transaction="editTransaction($event, 'widget')" @select-date="handleDateSelect" /></template>
      </WidgetGrid>
      <section v-if="homeLayout.widgets.some(w => w.kind === 'calendar') && viewMode === 'calendar'" ref="dateContent" tabindex="-1" :inert="preferences.editing || undefined" aria-label="所选日期交易" class="home-widget">
        <h3>{{ selectedDate }} · {{ dateTransactionsTotal }} 笔</h3>
        <p v-if="dateTransactionsLoading" role="status">正在加载</p><p v-else-if="dateTransactionsFailed" role="alert" class="widget-error">日期交易加载失败。<button type="button" class="finance-button is-subtle" @click="retryWithFocus($event, () => dateData.retry(), () => dateContent)">重试日期交易</button></p>
        <button v-for="{ transaction, presentation } in dateTransactionItems" :key="transaction.id" type="button" class="transaction-row" :aria-label="`${transactionTypes[transaction.type]} ${transaction.remark || presentation.title}`" :style="continuityStyle(transitionSource === 'date' && transitionRowId === transaction.id ? continuityName('transaction', transaction.id) : undefined)" @click="($event.currentTarget as HTMLElement).focus({ preventScroll: true }); editTransaction(transaction, 'date')">
          <span>{{ transactionTypes[transaction.type] }}</span>
          <span class="transaction-name">{{ transaction.remark || presentation.title }}</span>
          <strong :class="`amount-${presentation.tone}`">{{ presentation.displayAmount }}</strong>
        </button>
        <button v-if="dateData.hasMore.value" type="button" :disabled="dateTransactionsLoading" @click="loadMoreDateTransactions">加载更多日期交易</button>
      </section>
      <WidgetGallery :show-amounts="showAmount" :columns="widgetColumns" :available-width="previewGridWidth" :initial-size="homeLayout.widgets.find(w => w.id === configuringAccount)?.sizes[widgetViewport]" v-if="showGallery && preferences.editing" :layout="homeLayout" :viewport="widgetViewport" :accounts="accountData?.list ?? []" :accounts-failed="!accountData || loadFailures.includes('账户资产')" :initial-account-id="homeLayout.widgets.find(w => w.id === configuringAccount && w.kind === 'account')?.config.accountId" @close="closeGallery()" @add="addWidget" />
      <HomeDisplayEditor v-if="showDisplayEditor && preferences.editing" :layout="homeLayout" :remembered="rememberedDisplay" :viewport="widgetViewport" :accounts="accountData?.list ?? []" :accounts-failed="!accountData || loadFailures.includes('账户资产')" :accounts-loading="homeData.accountsLoading.value" :show-amounts="showAmount" :error="editingError" :home-issue="preferences.homeIssue" :can-undo="canUndo" @move="moveDisplayWidget" @hide="hideDisplayWidget" @add="addDisplayWidget" @configure="configureDisplayAccount" @cancel="cancelEditing" @save="finishEditing" @canvas="editOnCanvas" @retry-accounts="homeData.reloadAccounts()" @reload="reloadLatestHome" @restore="restoreDisplayDefaults" @undo="preferences.undoEdit()" />
    </div>

    <!-- Transaction Dialog -->
    <TransactionDialog
      :visible="showDialog"
      :edit-id="editingId"
      :continuity-name="dialogContinuityName"
      @update:visible="setTransactionDialogVisible"
    />
  </div>
</template>
