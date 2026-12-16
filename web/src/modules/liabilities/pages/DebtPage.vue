<script setup lang="ts">
import {
  uiMutedBody,
  uiCaptionBelow,
  uiWrappingRow,
  uiMutedCaption,
  uiSupportingCaption,
  uiCaptionParagraph,
  uiTwoColumnGrid,
  uiTwoColumnForm
} from '@/design-system/uiClasses'
import { computed, ref, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Layers, Plus, RefreshCw, ArrowUpRight, ReceiptText, RotateCcw } from '@lucide/vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import { retryWithFocus } from '@/design-system/retryFocus'
import OptionPicker from '@/design-system/components/OptionPicker.vue'
import DebtModal from '../components/DebtModal.vue'
import PrincipalProgress from '../components/PrincipalProgress.vue'
import FinanceListFooter from '@/design-system/components/FinanceListFooter.vue'
import DebtAllocationFields from '../components/DebtAllocationFields.vue'
import { useDebtWorkspace } from '../workspace'
import { liabilityQueries } from '../queries'
import type { DebtPlan, DebtOperation, DebtCommand, DebtOperationDetails } from '../debtApi'
import { useQueryClient } from '@tanstack/vue-query'
import { useQueryIdentity } from '@/platform/query'
import { buildDebtAllocation, buildDebtParts, buildDebtPayment, debtAmount, debtCents, formatDebtMoney, sumDebtCents,
  type DebtPartInput, type DebtPaymentInput } from '@/utils/debtAmounts'
import { debtBalanceBreakdown } from '../debtBalancePresentation'
import dayjs from 'dayjs'

const props = defineProps<{ embedded?: boolean; active?: boolean }>()
const route = useRoute()
const router = useRouter()
const workspace = useDebtWorkspace()
const { capabilities, accounts, plans, operations, loading, hasLoaded, loadError, pending, journalError,
  saving, writeError, detail, detailLoading, detailError, supported, canWrite,
  hasMoreOperations, historyLoading, historyError } = workspace
const scope = ref(typeof route.query.account_id === 'string' ? route.query.account_id : 'all')
const operationPlanId = ref('')
const historyRegion = ref<HTMLElement | null>(null)
const queryClient = useQueryClient()
const queryIdentity = useQueryIdentity()
const managedAccounts = computed(() => accounts.value.filter(account => account.debt_tracking_mode === 'managed'))
const currentAccount = computed(() => accounts.value.find(account => account.id === scope.value))
const scopeOptions = computed(() => [
  { value: 'all', label: '全部计划' },
  ...managedAccounts.value.map(account => ({ value: account.id, label: `${account.name}${account.is_archived ? '（已归档）' : ''}`, detail: `账户欠款 ¥${formatDebtMoney(account.current_balance)}` })),
  ...(currentAccount.value && currentAccount.value.debt_tracking_mode !== 'managed' ? [{ value: scope.value, label: `${currentAccount.value.name}（旧模式）` }] : []),
  { value: 'standalone', label: '独立计划', detail: '不关联账户的计划' },
])
const legacyScope = computed(() => currentAccount.value && currentAccount.value.debt_tracking_mode !== 'managed')
const reviewNeeded = computed(() => (currentAccount.value?.debt_unclassified ?? 0) !== 0)
const accountUsable = computed(() => currentAccount.value?.debt_tracking_mode === 'managed' &&
  !currentAccount.value.is_archived && !reviewNeeded.value)
const visiblePlans = computed(() => plans.value.filter(plan =>
  scope.value === 'all' || (scope.value === 'standalone' ? !plan.account_id : plan.account_id === scope.value)))
const visibleOperations = computed(() => operations.value.filter(op => scope.value !== 'standalone' || op.standalone_plan_id))
const totals = computed(() => visiblePlans.value.reduce((sum, plan) => ({
  principal: sum.principal + plan.principal_balance, interest: sum.interest + plan.interest_balance,
  paid: sum.paid + plan.principal_paid + plan.interest_paid,
}), { principal: 0, interest: 0, paid: 0 }))
// Account balance composition. Cumulative paid is deliberately excluded: it is
// historical and must never be folded into the current balance.
const balanceBreakdown = computed(() => {
  const account = currentAccount.value
  if (!account || account.debt_tracking_mode !== 'managed') return null
  return debtBalanceBreakdown({
    balance: Number(account.current_balance ?? 0),
    principal: totals.value.principal,
    interest: totals.value.interest,
    unplanned: Number(account.unplanned_debt ?? 0),
    unapplied: Number(account.unapplied_payment ?? 0),
  })
})
const balanceAriaLabel = computed(() => {
  const value = balanceBreakdown.value
  // Never announce a composition when the figures do not reconcile or a payment is unapplied.
  if (!value || !value.segmentable) return ''
  const parts = value.segments.map(segment => `${segment.label} ¥${formatDebtMoney(segment.amount)}`).join('，')
  return `账户欠款 ¥${formatDebtMoney(value.balance)} 由${parts}构成`
})
const sourceAccounts = computed(() => accounts.value.filter(account => !account.is_archived && account.id !== currentAccount.value?.id))
const dialog = ref<'' | 'plan' | 'payment' | 'allocation' | 'interest' | 'reverse'>('')
const showOperation = ref(false)
const dialogTrigger = ref<HTMLElement | null>(null)
const workspaceHeading = ref<HTMLElement | null>(null)
const operationRegion = ref<HTMLElement | null>(null)
const actionRegion = ref<HTMLElement | null>(null)
const actionErrorRegion = ref<HTMLElement | null>(null)
const operationId = ref('')
const allocationRequest = ref<{ parent: DebtOperationDetails; replacement?: DebtOperation } | null>(null)
const actionError = ref('')
const targetedPlan = ref<DebtPlan | null>(null)
const actionOperation = ref<DebtOperationDetails | null>(null)
const replacing = ref<DebtOperationDetails | null>(null)
const allocationLoading = ref(false)
const allocationReady = ref(false)
let allocationGeneration = 0
const planForm = ref({ name: '', target: '', original: '', principal: '', booked: '', estimated: '' })
const paymentForm = ref<DebtPaymentInput>({ amount: '', source_kind: 'account', source_account_id: '', unplanned_amount: '', unapplied_amount: '', occurred_at: '' })
const parts = ref<DebtPartInput[]>([])
const interestForm = ref({ amount: '', occurred_at: '' })
const allocationUnplanned = ref('')
const activeFormPlans = ref<DebtPlan[]>([])
const availableCents = computed(() => {
  const amount = actionOperation.value?.unallocated_amount
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null
  return sumDebtCents(Math.round(amount * 100), Math.round((replacing.value?.operation.amount ?? 0) * 100))
})
const partSummary = computed(() => {
  try {
    return formatDebtMoney(debtAmount(sumDebtCents(buildDebtParts(parts.value).totalCents,
      debtCents(dialog.value === 'allocation' ? allocationUnplanned.value : paymentForm.value.unplanned_amount),
      dialog.value === 'payment' ? debtCents(paymentForm.value.unapplied_amount) : 0)))
  } catch { return '金额待核对' }
})
const allocationDifference = computed(() => {
  if (dialog.value !== 'payment') return null
  try {
    return sumDebtCents(buildDebtParts(parts.value).totalCents,
      debtCents(paymentForm.value.unplanned_amount), debtCents(paymentForm.value.unapplied_amount)) - debtCents(paymentForm.value.amount, '付款金额')
  } catch { return null }
})
const paymentReady = computed(() => {
  if (dialog.value !== 'payment') return true
  try { return allocationDifference.value === 0 && debtCents(paymentForm.value.amount) > 0 } catch { return false }
})
const dialogTitle = computed(() => ({ plan: '新建分期计划', payment: '登记付款', allocation: replacing.value ? '重新分配' : '分配付款',
  interest: '登记已入账利息', reverse: '撤销分期操作', '': '' })[dialog.value])

async function loadData() {
  await workspace.loadData(!['all', 'standalone'].includes(scope.value) ? scope.value : '', {
    ...(operationPlanId.value ? { plan_id: operationPlanId.value } : {}),
    ...(scope.value === 'standalone' ? { standalone_only: true } : {}),
  })
}
watch(scope, () => {
  operationPlanId.value = ''
  closeDialog()
  const routeScope = typeof route.query.account_id === 'string' ? route.query.account_id : 'all'
  if (scope.value !== routeScope) {
    closeDetails()
    void router.replace({ path: '/reminders', query: scope.value === 'all' ? {} : { account_id: scope.value } })
  } else if (typeof route.query.operation_id !== 'string') closeDetails()
  void loadData()
})
watch(operationPlanId, () => void loadData())
watch(() => props.active, active => {
  if (active !== false) return
  closeDialog()
  closeDetails()
})
watch(() => route.query.account_id, id => {
  const value = typeof id === 'string' ? id : 'all'
  if (value !== scope.value) scope.value = value
})
watch(() => route.query.operation_id, id => { if (typeof id === 'string') void openOperation(id) })
void loadData().then(() => { if (typeof route.query.operation_id === 'string' && supported.value) void openOperation(route.query.operation_id) })

function scopeName(id: string | null) { return id ? accounts.value.find(account => account.id === id)?.name || '关联账户' : '独立计划' }
function planName(id: string) { return plans.value.find(plan => plan.id === id)?.name || '分期计划' }
async function showPlanHistory(plan: DebtPlan) {
  operationPlanId.value = plan.id
  await nextTick()
  historyRegion.value?.scrollIntoView({ block: 'start' })
}
function operationName(op: DebtOperation) {
  return ({ account_open: '账户期初', plan_open: '建立计划', payment: '登记付款', transfer_payment: '转账待分配',
    allocation: '付款分配', interest_charge: '利息入账', account_change: '账户变动', reversal: '纠错撤销' } as Record<string, string>)[op.kind] || '财务操作'
}
function planStatus(plan: DebtPlan) { return ({ active: '还款中', cleared: '当前余额已还清', cancelled: '已取消' } as Record<string, string>)[plan.status] ?? plan.status }
function emptyParts(items: DebtPlan[]) { return items.map(plan => ({ plan_id: plan.id, principal: '', booked_interest: '', cash_interest: '' })) }
function resetAction() { actionError.value = ''; writeError.value = ''; replacing.value = null }
function closeDialog() {
  if (saving.value) return
  allocationGeneration += 1
  dialog.value = ''
  allocationLoading.value = false
  actionError.value = ''
}
function rememberTrigger(event?: Event) {
  if (!event) return
  const target = event.currentTarget
  // Pointer clicks do not focus buttons in every browser. Keep the page
  // trigger when moving from a receipt to an action dialog.
  if (target instanceof HTMLElement && !target.closest('[role="dialog"]')) dialogTrigger.value = target
}
function openPlan(event?: Event) {
  if (!canWrite.value) return
  rememberTrigger(event)
  resetAction()
  planForm.value = { name: '', target: accountUsable.value ? scope.value : 'standalone', original: '', principal: '', booked: '', estimated: '' }
  dialog.value = 'plan'
}
function openPayment(plan?: DebtPlan, event?: Event) {
  if (!canWrite.value || (plan?.account_id ? !accountUsable.value : !plan && !accountUsable.value)) return
  rememberTrigger(event)
  resetAction()
  targetedPlan.value = plan?.account_id ? null : plan ?? null
  const items = plan && !plan.account_id ? [plan] : plans.value.filter(item => item.account_id === currentAccount.value?.id && item.status !== 'cancelled')
  activeFormPlans.value = items
  parts.value = emptyParts(items)
  paymentForm.value = { amount: '', source_kind: 'account', source_account_id: '', unplanned_amount: '', unapplied_amount: '', occurred_at: dayjs().format('YYYY-MM-DDTHH:mm') }
  dialog.value = 'payment'
}
function openInterest(plan: DebtPlan, event?: Event) {
  if (!canWrite.value || plan.status === 'cancelled') return
  rememberTrigger(event)
  resetAction()
  targetedPlan.value = plan
  interestForm.value = { amount: '', occurred_at: dayjs().format('YYYY-MM-DDTHH:mm') }
  dialog.value = 'interest'
}
async function openOperation(id: string, event?: Event) {
  rememberTrigger(event)
  operationId.value = id
  showOperation.value = true
  await workspace.openOperation(id)
}
function closeDetails() { showOperation.value = false; workspace.closeOperation() }

function retryOperation(event: Event) {
  const id = operationId.value
  return retryWithFocus(event, () => workspace.openOperation(id), () => operationRegion.value)
}

function retryAllocation(event: Event) {
  const request = allocationRequest.value
  if (request) return retryWithFocus(event, () => openAllocation(request.parent, request.replacement), () => actionRegion.value)
}

async function openAllocation(parent: DebtOperationDetails, replacement?: DebtOperation) {
  if (!canWrite.value || parent.operation.reversed_by) return
  allocationRequest.value = { parent, replacement }
  const generation = ++allocationGeneration
  resetAction()
  actionOperation.value = parent
  dialog.value = 'allocation'
  showOperation.value = false
  allocationLoading.value = true
  allocationReady.value = false
  try {
    const current = await queryClient.fetchQuery({ ...liabilityQueries.operation(queryIdentity.value, parent.operation.id), staleTime: 0 })
    const prior = replacement ? await queryClient.fetchQuery({ ...liabilityQueries.operation(queryIdentity.value, replacement.id), staleTime: 0 }) : null
    if (generation !== allocationGeneration) return
    if (current.operation.reversed_by || (prior && (prior.operation.reversed_by || prior.operation.payment_id !== current.operation.id))) throw Error('该付款或分配已变更，请重新打开凭证')
    actionOperation.value = current
    replacing.value = prior
    activeFormPlans.value = plans.value.filter(plan => plan.account_id === current.operation.account_id && plan.status !== 'cancelled')
    parts.value = emptyParts(activeFormPlans.value).map(row => {
      const old = prior?.allocations?.find(item => item.plan_id === row.plan_id)
      return old ? { ...row, principal: String(old.principal_paid_delta), booked_interest: String(old.interest_paid_delta), cash_interest: '' } : row
    })
    allocationUnplanned.value = prior ? String(prior.operation.unplanned_payment) : ''
    if (availableCents.value === null || !Array.isArray(current.active_allocations)) throw Error('后端尚未提供完整的付款额度，请更新后端后再分配')
    allocationReady.value = true
  } catch (error) { if (generation === allocationGeneration) actionError.value = (error as Error).message }
  finally { if (generation === allocationGeneration) allocationLoading.value = false }
}

function openReverse(value: DebtOperationDetails) {
  if (!canWrite.value || value.operation.reversed_by || ['account_open', 'reversal'].includes(value.operation.kind)) return
  resetAction()
  actionOperation.value = value
  showOperation.value = false
  dialog.value = 'reverse'
}

async function submitDialog() {
  if (saving.value || !canWrite.value || allocationLoading.value) return
  actionError.value = ''
  try {
    let command: DebtCommand
    if (dialog.value === 'plan') {
      const form = planForm.value
      const original = debtCents(form.original, '原始本金'), principal = debtCents(form.principal, '开始追踪时本金')
      if (!form.name.trim() || [...form.name.trim()].length > 100 || principal > original) throw Error('请输入有效计划名称，开始追踪时本金不能超过原始本金')
      const account = managedAccounts.value.find(item => item.id === form.target)
      if (form.target !== 'standalone' && (!account || account.is_archived || account.debt_unclassified)) throw Error('请选择可使用的多分期账户')
      const booked = debtCents(form.booked, '已入账利息')
      if (account && sumDebtCents(principal, booked) > Math.round((account.unplanned_debt ?? 0) * 100)) throw Error('计划本金与已入账利息不能超过未归计划欠款')
      command = { kind: 'plan', target: form.target, payload: {
        name: form.name.trim(), scope: account ? 'account' : 'standalone', ...(account ? { account_id: account.id } : {}),
        original_principal: debtAmount(original), opening_principal: debtAmount(principal), booked_interest: debtAmount(booked),
        ...(form.estimated.trim() ? { estimated_interest: debtAmount(debtCents(form.estimated, '预计利息')) } : {}),
      } }
    } else if (dialog.value === 'payment') {
      const independent = targetedPlan.value
      if (!independent && !accountUsable.value) throw Error('当前账户不可付款，请重新加载核对')
      if (paymentForm.value.source_kind === 'account' && !sourceAccounts.value.some(account => account.id === paymentForm.value.source_account_id)) throw Error('请选择有效付款账户')
      command = { kind: 'payment', target: independent?.id || scope.value,
        payload: buildDebtPayment(paymentForm.value, parts.value, independent ? { standalone_plan_id: independent.id } : { account_id: scope.value }, capabilities.value?.external_cash_interest === true) }
    } else if (dialog.value === 'allocation') {
      if (!allocationReady.value || availableCents.value === null || !actionOperation.value) throw Error('付款额度不可用，请重新加载凭证')
      command = { kind: 'allocation', target: actionOperation.value.operation.id,
        payload: buildDebtAllocation(parts.value, allocationUnplanned.value, availableCents.value, replacing.value?.operation.id) }
    } else if (dialog.value === 'interest') {
      const amount = debtCents(interestForm.value.amount, '入账利息')
      if (!amount || !targetedPlan.value) throw Error('入账利息须大于零')
      command = { kind: 'interest', target: targetedPlan.value.id, payload: { amount: debtAmount(amount),
        ...(interestForm.value.occurred_at ? { occurred_at: new Date(interestForm.value.occurred_at).toISOString() } : {}) } }
    } else if (dialog.value === 'reverse' && actionOperation.value) {
      command = { kind: 'reversal', target: actionOperation.value.operation.id, payload: {} }
    } else return
    if (await workspace.execute(command)) {
      dialog.value = ''
      closeDetails()
      await loadData()
    }
  } catch (error) {
    actionError.value = (error as Error).message
    await nextTick()
    if (dialog.value && props.active !== false) actionErrorRegion.value?.focus({ preventScroll: false })
  }
}

async function confirmPending() {
  if (await workspace.execute()) { dialog.value = ''; closeDetails(); await loadData() }
}
defineExpose({ refresh: loadData, loading, saving })
</script>

<template>
  <component :is="props.embedded ? 'div' : FinancePage" class="debt-workspace"
    v-bind="props.embedded ? {} : { title: '分期管理', icon: Layers, backLabel: '返回我的钱包' }"
    @back="router.push('/accounts')">
    <template v-if="!props.embedded" #actions>
      <button aria-label="刷新分期数据" :disabled="loading || saving" class="debt-icon finance-icon-button" @click="retryWithFocus($event, loadData, () => workspaceHeading)"><RefreshCw :size="19" :class="{ 'animate-spin': loading }" /></button>
    </template>

    <div class="mx-auto max-w-3xl space-y-5" :aria-busy="loading">
      <h2 ref="workspaceHeading" tabindex="-1" class="sr-only">账户与分期</h2>
      <div v-if="loadError" role="alert" class="debt-warning finance-notice is-error">
        <p>{{ loadError }}</p><p v-if="hasLoaded" class="mt-1">已加载的内容仍保留，新的财务操作暂已停用。</p>
        <button class="debt-text-button mt-2" :disabled="loading" @click="retryWithFocus($event, loadData, () => workspaceHeading)">重新加载</button>
      </div>
      <p v-else-if="loading" role="status" :class="uiMutedBody">{{ hasLoaded ? '分期数据更新中…' : '正在加载分期…' }}</p>
      <div v-if="hasLoaded && !supported && !loadError" class="debt-panel finance-card p-6">
        <h2 class="font-bold">当前后端尚未开放多分期管理</h2>
        <p class="mt-2 text-sm leading-relaxed text-(--ledger-text-secondary)">现有账户和旧模式还款继续使用。更新后端后，可为新负债账户启用多分期。</p>
        <button class="debt-primary finance-button is-primary mt-4" @click="router.push('/accounts')">返回我的钱包</button>
      </div>
      <template v-if="supported && hasLoaded">
        <div v-if="journalError" role="alert" class="debt-warning finance-notice is-warning">{{ journalError }}<button class="debt-text-button ml-2" :disabled="loading" @click="retryWithFocus($event, loadData, () => workspaceHeading)">重试读取</button></div>
        <div v-if="pending" role="alert" class="debt-warning finance-notice is-warning space-y-2">
          <h2 class="font-bold">上次操作结果尚未确认</h2>
          <p class="text-sm leading-relaxed">原金额、目标和请求已保留。确认结果会重发同一请求，不会新建一笔付款。确认前暂停新的财务操作。</p>
          <p class="break-all text-xs">操作：{{ pending.kind === 'payment' ? '登记付款' : pending.kind === 'allocation' ? '付款分配' : pending.kind === 'plan' ? '新建计划' : pending.kind === 'interest' ? '利息入账' : '纠错撤销' }}<span v-if="'amount' in pending.payload"> · ¥{{ formatDebtMoney(Number(pending.payload.amount)) }}</span></p>
          <button :aria-busy="saving" :disabled="saving" class="debt-primary finance-button is-primary" @click="retryWithFocus($event, confirmPending, () => workspaceHeading)">{{ saving ? '正在确认…' : '确认上次操作结果' }}</button>
        </div>
        <p v-if="writeError && !dialog" role="alert" class="debt-warning finance-notice is-error">{{ writeError }}</p>

        <div v-if="!loading && !loadError && !managedAccounts.some(account => !account.is_archived)" class="debt-panel finance-card p-5 text-sm leading-relaxed">
          <p class="font-semibold">为一个账户管理多笔计划</p>
          <p :class="uiCaptionBelow">在账户页新建信用卡或贷款账户，选择“多分期”管理方式。已有旧模式账户与还款提醒继续保留，不自动转换。</p>
          <RouterLink to="/accounts" class="debt-text-button mt-2">前往账户添加账户</RouterLink>
        </div>
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div class="debt-scope"><span class="debt-caption">查看范围</span><OptionPicker v-model="scope" :options="scopeOptions" label="分期账户范围" :disabled="saving" /></div>
          <button class="debt-primary finance-button is-primary" :disabled="!canWrite" @click="openPlan($event)"><Plus :size="17" />新建计划</button>
        </div>
        <div v-if="legacyScope" class="debt-panel finance-card p-5 text-sm leading-relaxed">
          此账户保持旧模式，已有还款和历史余额没有转换。
          <RouterLink :to="{ path: '/reminders', query: { account_id: scope, view: 'reminders' } }" class="debt-text-button ml-1">查看还款提醒</RouterLink>
        </div>
        <div v-if="reviewNeeded" role="alert" class="debt-warning finance-notice is-warning">此账户有 ¥{{ formatDebtMoney(currentAccount?.debt_unclassified ?? 0) }} 待核对差量，新的付款与分配已停用。可查看原凭证并按原影响撤销。</div>
        <div v-if="currentAccount?.is_archived" class="debt-warning finance-notice is-warning">此账户已归档。请先在我的钱包恢复账户，再登记新的付款。</div>

        <section class="debt-panel finance-card overflow-hidden" aria-label="分期余额概览">
          <div v-if="balanceBreakdown" class="debt-balance-composition border-t border-(--ledger-divider) bg-(--ledger-info-surface) p-5">
            <div class="flex flex-wrap items-baseline justify-between gap-3">
              <p class="debt-caption">账户欠款</p>
              <p class="debt-balance-total font-nums">¥{{ formatDebtMoney(balanceBreakdown.balance) }}</p>
            </div>
            <p class="debt-paid-inline">累计已付 <strong class="font-nums">¥{{ formatDebtMoney(totals.paid) }}</strong><span class="debt-caption-sub">（历史，不计入欠款）</span></p>
            <template v-if="balanceBreakdown.segmentable && balanceBreakdown.gross > 0">
              <div class="debt-balance-track" role="img" :aria-label="balanceAriaLabel">
                <i v-for="segment in balanceBreakdown.segments" :key="segment.key" class="debt-balance-segment" :class="`is-${segment.key}`" :style="{ width: `${segment.ratio * 100}%` }"></i>
              </div>
              <ul class="debt-balance-legend">
                <li v-for="segment in balanceBreakdown.segments" :key="segment.key" class="debt-legend-item">
                  <span class="debt-legend-dot" :class="`is-${segment.key}`" aria-hidden="true"></span>
                  <span class="debt-legend-label">{{ segment.label }}</span>
                  <strong class="debt-legend-amount font-nums">¥{{ formatDebtMoney(segment.amount) }}</strong>
                </li>
              </ul>
            </template>
            <ul v-else-if="balanceBreakdown.gross > 0 || balanceBreakdown.unapplied > 0 || balanceBreakdown.difference !== 0 || balanceBreakdown.anomalies.length" class="debt-balance-raw">
              <li>待还本金 <strong class="font-nums">¥{{ formatDebtMoney(balanceBreakdown.principal) }}</strong></li>
              <li>已入账未付利息 <strong class="font-nums">¥{{ formatDebtMoney(balanceBreakdown.interest) }}</strong></li>
              <li>未归计划欠款 <strong class="font-nums">¥{{ formatDebtMoney(balanceBreakdown.unplanned) }}</strong></li>
              <li v-if="balanceBreakdown.unapplied < 0">未分配付款 <strong class="font-nums">¥{{ formatDebtMoney(balanceBreakdown.unapplied) }}</strong></li>
              <li v-else-if="balanceBreakdown.unapplied > 0">未分配付款（扣减） <strong class="font-nums">−¥{{ formatDebtMoney(balanceBreakdown.unapplied) }}</strong></li>
            </ul>
            <div v-if="balanceBreakdown.difference !== 0 || balanceBreakdown.anomalies.length" role="status" class="debt-warning finance-notice is-warning debt-balance-notice">
              <template v-for="message in balanceBreakdown.anomalies" :key="message">{{ message === '构成合计与账户欠款不一致' ? `构成合计与账户欠款相差 ¥${formatDebtMoney(Math.abs(balanceBreakdown.difference))}` : message }}，</template>已按账户原口径展示。
            </div>
            <div :class="uiWrappingRow"><details class="debt-balance-explainer"><summary>余额说明</summary><p>计划本金与已入账未付利息，加上未归计划欠款，再减去未分配付款，构成账户当前欠款。建立计划只划分已有欠款；预计利息与累计已付均不计入当前欠款。还清当前余额不代表银行已出具合同结清证明。</p></details>
              <button class="debt-primary finance-button is-primary" :disabled="!canWrite || !accountUsable" @click="openPayment(undefined, $event)"><ArrowUpRight :size="17" />登记付款</button>
            </div>
          </div>
          <div v-else class="p-5">
            <ul class="debt-balance-raw">
              <li>待还本金 <strong class="font-nums">¥{{ formatDebtMoney(totals.principal) }}</strong></li>
              <li>已入账未付利息 <strong class="font-nums">¥{{ formatDebtMoney(totals.interest) }}</strong></li>
              <li>累计已付 <strong class="font-nums">¥{{ formatDebtMoney(totals.paid) }}</strong></li>
            </ul>
          </div>
        </section>

        <section aria-label="分期计划">
          <div class="mb-3 flex items-center justify-between"><h2 class="text-sm font-bold">分期计划</h2><span :class="uiMutedCaption">{{ visiblePlans.length }} 笔</span></div>
          <div v-if="!visiblePlans.length" class="debt-panel finance-card px-5 py-10 text-center text-sm text-(--ledger-text-secondary)">暂无分期计划。可将未归计划欠款拆分为多笔计划，或建立独立计划。</div>
          <div class="grid gap-4">
            <article v-for="plan in visiblePlans" :key="plan.id" class="debt-panel finance-card debt-plan-card min-w-0 p-5" :aria-label="`分期 ${plan.name}`">
              <div class="flex items-start justify-between gap-3"><div class="min-w-0"><h3 class="wrap-anywhere font-bold">{{ plan.name }}</h3><p class="mt-1 wrap-anywhere text-xs text-(--ledger-text-secondary)">{{ scopeName(plan.account_id) }}</p></div>
                <span class="shrink-0 rounded-full bg-(--ledger-info-surface) px-2.5 py-1 text-[11px] text-(--ledger-info-text)  ">{{ planStatus(plan) }}</span></div>
              <div class="mt-5 grid grid-cols-2 gap-3 text-sm"><div><p class="debt-caption">待还本金</p><p class="mt-1 font-nums font-bold">¥{{ formatDebtMoney(plan.principal_balance) }}</p></div><div><p class="debt-caption">已入账未付利息</p><p class="mt-1 font-nums font-bold">¥{{ formatDebtMoney(plan.interest_balance) }}</p></div></div>
              <PrincipalProgress :plan="plan" />
              <p class="mt-3 font-nums text-xs leading-relaxed text-(--ledger-text-secondary)">已付本金 ¥{{ formatDebtMoney(plan.principal_paid) }} · 已付利息 ¥{{ formatDebtMoney(plan.interest_paid) }}</p>
              <p v-if="plan.estimated_interest !== null" :class="uiCaptionBelow">预计未来利息 ¥{{ formatDebtMoney(plan.estimated_interest) }}（不计入欠款）</p>
              <div class="mt-4 flex flex-wrap gap-2 border-t border-(--ledger-divider) pt-3 ">
                <template v-if="plan.status !== 'cancelled'">
                  <button v-if="!plan.account_id" class="debt-secondary finance-button is-subtle" :disabled="!canWrite" @click="openPayment(plan, $event)">登记付款</button>
                  <button v-else class="debt-secondary finance-button is-subtle" @click="scope = plan.account_id!">查看所属账户</button>
                  <button class="debt-secondary finance-button is-subtle" :disabled="!canWrite" @click="openInterest(plan, $event)">利息入账</button>
                </template>
                <button v-if="capabilities?.operation_history" class="debt-secondary finance-button is-subtle" @click="showPlanHistory(plan)">操作凭证</button>
              </div>
            </article>
          </div>
        </section>

        <section ref="historyRegion" tabindex="-1" aria-label="分期操作记录" class="scroll-mt-28">
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 class="text-sm font-bold">操作记录</h2><span :class="uiMutedCaption">{{ capabilities?.operation_history ? '已加载' : '最近' }} {{ visibleOperations.length }} 条</span></div>
          <label v-if="capabilities?.operation_history" class="debt-label mb-3">凭证范围
            <select v-model="operationPlanId" aria-label="分期凭证范围" class="debt-input ledger-form-control" :disabled="loading || saving">
              <option value="">当前查看范围的全部凭证</option>
              <option v-for="plan in visiblePlans" :key="plan.id" :value="plan.id">{{ plan.name }}</option>
            </select>
          </label>
          <p v-else :class="uiSupportingCaption">当前后端仅返回最近 100 条全局或账户凭证。更新后端后可按计划查询并加载更早记录。</p>
          <div class="debt-panel finance-card divide-y divide-(--ledger-divider) overflow-hidden ">
            <p v-if="!visibleOperations.length" class="p-8 text-center text-sm text-(--ledger-text-secondary)">暂无操作记录</p>
            <button v-for="op in visibleOperations" :key="op.id" class="flex min-h-20 w-full items-center gap-3 px-4 py-4 text-left hover:bg-(--ledger-action-subtle) active:bg-(--ledger-selection)"
              :aria-label="`查看凭证 ${operationName(op)} ${op.id}`" @click="openOperation(op.id, $event)">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-(--ledger-info-surface) text-(--ledger-link) "><RotateCcw v-if="op.kind === 'reversal'" :size="19" /><ReceiptText v-else :size="19" /></div>
              <div class="min-w-0 flex-1"><p class="text-sm font-semibold">{{ operationName(op) }} <span v-if="op.reversed_by" class="ml-1 text-xs font-normal text-(--ledger-text-secondary)">已撤销</span></p><p class="mt-1 wrap-anywhere text-xs text-(--ledger-text-secondary)">{{ scopeName(op.account_id) }} · {{ dayjs(op.occurred_at).format('MM-DD HH:mm') }}</p></div>
              <span v-if="op.amount" class="debt-operation-amount font-nums text-sm font-bold">¥{{ formatDebtMoney(op.amount) }}</span>
            </button>
          </div>
          <FinanceListFooter v-if="capabilities?.operation_history && visibleOperations.length > 0"
            label="分期凭证列表加载" :count="visibleOperations.length" :has-more="hasMoreOperations"
            :loading="historyLoading || loading" :error="historyError" more-label="加载更早凭证"
            retry-label="重试加载更早凭证" @more="retryWithFocus($event, workspace.loadMoreOperations, () => historyRegion)" />
        </section>
      </template>
    </div>

    <DebtModal v-if="props.active !== false && showOperation" title="分期操作凭证" :return-focus="dialogTrigger" :fallback-focus="workspaceHeading" @close="closeDetails">
      <section ref="operationRegion" tabindex="-1" aria-label="分期凭证内容" class="debt-receipt-content" :aria-busy="detailLoading">
      <button type="button" class="debt-text-button mb-2" :disabled="detailLoading" @click="retryOperation">重新加载凭证</button>
      <p v-if="detailLoading" role="status" :class="uiMutedBody">正在加载凭证…</p>
      <div v-else-if="detailError" role="alert" class="debt-warning finance-notice is-error">{{ detailError }}</div>
      <template v-else-if="detail">
        <div class="space-y-4">
          <div><h3 class="text-lg font-bold">{{ operationName(detail.operation) }}<span v-if="detail.operation.reversed_by" class="ml-2 text-sm font-normal text-(--ledger-text-secondary)">已撤销</span></h3><p class="mt-1 break-all text-xs text-(--ledger-text-secondary)">凭证号 {{ detail.operation.id }}</p><p :class="uiCaptionBelow">{{ dayjs(detail.operation.occurred_at).format('YYYY-MM-DD HH:mm') }}</p></div>
          <p v-if="detail.operation.amount" class="font-nums text-2xl font-bold">¥{{ formatDebtMoney(detail.operation.amount) }}</p>
          <div v-if="['payment', 'transfer_payment'].includes(detail.operation.kind)" class="rounded-2xl bg-(--ledger-info-surface) p-4 text-sm ">
            <p>当前可分配 <strong class="font-nums">{{ typeof detail.unallocated_amount === 'number' ? `¥${formatDebtMoney(detail.unallocated_amount)}` : '后端未提供' }}</strong></p>
            <p :class="uiCaptionBelow">后续分配只改变债务归属，不再次扣款。</p>
          </div>
          <div v-for="part in detail.allocations || []" :key="part.id" class="rounded-xl bg-(--ledger-surface-subtle) p-3 text-sm "><p class="wrap-anywhere font-semibold">{{ planName(part.plan_id) }}</p><p class="mt-1 text-xs leading-relaxed text-(--ledger-text-secondary)">本金变化 ¥{{ formatDebtMoney(part.principal_delta) }} · 未付利息变化 ¥{{ formatDebtMoney(part.interest_delta) }}</p></div>
          <div v-for="effect in detail.account_effects || []" :key="effect.id" class="text-sm"><p class="wrap-anywhere font-medium">{{ scopeName(effect.account_id) }}</p><p class="mt-1 font-nums text-xs text-(--ledger-text-secondary)">¥{{ formatDebtMoney(effect.balance_before) }} → ¥{{ formatDebtMoney(effect.balance_after) }}</p></div>
          <div v-if="detail.active_allocations?.length" class="space-y-2">
            <h3 class="text-sm font-bold">有效后续分配</h3>
            <div v-for="child in detail.active_allocations" :key="child.id" class="flex items-center justify-between gap-2 rounded-xl border border-(--ledger-divider) p-3 "><span class="font-nums text-sm">¥{{ formatDebtMoney(child.amount) }}</span><button class="debt-secondary finance-button is-subtle" :disabled="!canWrite" @click="openAllocation(detail!, child)">重新分配</button></div>
          </div>
          <div v-if="detail.operation.kind === 'allocation' && detail.operation.payment_id">
            <button class="debt-text-button" @click="openOperation(detail!.operation.payment_id!)">查看原付款与其他分配</button>
          </div>
          <RouterLink v-if="detail.operation.account_id" :to="`/account-logs/${detail.operation.account_id}`" class="debt-text-button" @click="closeDetails">查看账户流水</RouterLink>
        </div>
      </template>
      </section>
      <template #footer>
        <button v-if="detail && !detail.operation.reversed_by && ['payment', 'transfer_payment'].includes(detail.operation.kind)" class="debt-primary finance-button is-primary"
          :disabled="!canWrite || !(detail.unallocated_amount! > 0)" @click="openAllocation(detail)">分配付款</button>
        <button v-if="detail && !detail.operation.reversed_by && !['account_open', 'reversal'].includes(detail.operation.kind)" class="debt-secondary finance-button is-subtle is-danger" :disabled="!canWrite" @click="openReverse(detail)">撤销此操作</button>
        <button class="debt-secondary finance-button is-subtle" @click="closeDetails">关闭</button>
      </template>
    </DebtModal>

    <DebtModal v-if="props.active !== false && dialog" :title="dialogTitle" :busy="saving" :return-focus="dialogTrigger" :fallback-focus="workspaceHeading" @close="closeDialog">
      <form id="debt-action-form" ref="actionRegion" tabindex="-1" aria-label="分期操作表单" class="space-y-4" @submit.prevent="submitDialog">
        <p v-if="actionError || writeError" ref="actionErrorRegion" tabindex="-1" role="alert" class="debt-warning finance-notice is-error">{{ actionError || writeError }}</p>
        <p v-if="pending" role="status" class="debt-warning finance-notice is-warning">此次操作结果尚未确认。关闭表单后，请使用页面上的“确认上次操作结果”，原请求已锁定保留。</p>
        <fieldset :disabled="saving || !!pending" class="min-w-0 space-y-4 disabled:opacity-70">
          <template v-if="dialog === 'plan'">
            <label class="debt-label">计划名称<input v-model="planForm.name" aria-label="计划名称" maxlength="100" class="debt-input ledger-form-control" placeholder="例如：家电分期"></label>
            <label class="debt-label">所属账户<select v-model="planForm.target" aria-label="计划所属账户" class="debt-input ledger-form-control"><option value="standalone">独立计划（不关联账户）</option><option v-for="account in managedAccounts.filter(item => !item.is_archived)" :key="account.id" :value="account.id">{{ account.name }}</option></select></label>
            <p :class="uiCaptionParagraph">关联计划只划分已有欠款，不增加账户负债；历史已还金额不会由这两个本金字段反推。</p>
            <div :class="uiTwoColumnGrid">
              <label class="debt-label">原始本金<input v-model="planForm.original" aria-label="原始本金" inputmode="decimal" class="debt-input ledger-form-control" placeholder="0.00"></label>
              <label class="debt-label">开始追踪时本金<input v-model="planForm.principal" aria-label="开始追踪时本金" inputmode="decimal" class="debt-input ledger-form-control" placeholder="0.00"></label>
              <label class="debt-label">已入账未付利息<input v-model="planForm.booked" aria-label="计划已入账利息" inputmode="decimal" class="debt-input ledger-form-control" placeholder="0.00"></label>
              <label class="debt-label">预计未来利息（可选）<input v-model="planForm.estimated" aria-label="预计未来利息" inputmode="decimal" class="debt-input ledger-form-control" placeholder="不计入欠款"></label>
            </div>
          </template>
          <template v-if="dialog === 'payment'">
            <p :class="uiMutedBody">付款目标：{{ targetedPlan?.name || currentAccount?.name }}</p>
            <label class="debt-label">本次付款金额<input v-model="paymentForm.amount" aria-label="本次付款金额" inputmode="decimal" class="debt-input ledger-form-control" placeholder="0.00"></label>
            <div :class="uiTwoColumnForm">
              <label class="debt-label">付款来源<select v-model="paymentForm.source_kind" aria-label="付款来源" class="debt-input ledger-form-control"><option value="account">账本中的真实账户</option><option value="external">外部来源（不扣账本资金）</option></select></label>
              <label v-if="paymentForm.source_kind === 'account'" class="debt-label">付款账户<select v-model="paymentForm.source_account_id" aria-label="付款账户" class="debt-input ledger-form-control"><option value="" disabled>请选择付款账户</option><option v-for="account in sourceAccounts" :key="account.id" :value="account.id">{{ account.name }}</option></select></label>
            </div>
            <p :class="uiCaptionParagraph">已入账利息付款不重复记费用；当次利息是本次新发生的费用，外部来源暂不支持。</p>
            <DebtAllocationFields v-model="parts" :plans="activeFormPlans" cash-interest />
            <div v-if="!targetedPlan" :class="uiTwoColumnGrid">
              <label class="debt-label">偿还未归计划欠款<input v-model="paymentForm.unplanned_amount" aria-label="偿还未归计划欠款" inputmode="decimal" class="debt-input ledger-form-control" placeholder="0.00"></label>
              <label class="debt-label">暂不分配<input v-model="paymentForm.unapplied_amount" aria-label="暂不分配金额" inputmode="decimal" class="debt-input ledger-form-control" placeholder="0.00"></label>
            </div>
            <label class="debt-label">付款时间<input v-model="paymentForm.occurred_at" aria-label="付款时间" type="datetime-local" class="debt-input ledger-form-control"></label>

          </template>
          <template v-if="dialog === 'allocation'">
            <button type="button" class="debt-text-button" :disabled="allocationLoading || !canWrite" @click="retryAllocation">重新核对付款额度</button>
            <p :class="uiCaptionParagraph">重新核对会按当前凭证更新分配输入。</p>
            <p v-if="allocationLoading" role="status" :class="uiMutedBody">正在核对原付款与剩余额度…</p>
            <div v-else-if="!allocationReady" class="debt-warning finance-notice is-warning">付款额度尚未核对成功，暂不能填写分配。</div>
            <template v-else>
              <p class="rounded-xl bg-(--ledger-info-surface) p-3 text-sm ">本次可分配额度 <strong class="font-nums">{{ availableCents === null ? '暂不可用' : `¥${formatDebtMoney(debtAmount(availableCents))}` }}</strong></p>
              <p :class="uiCaptionParagraph">{{ replacing ? '保存时原子撤销选中的旧分配，再应用下面的新分配。' : '本次只分配该付款的剩余额度。' }}付款账户不会再次扣款，不能改成当次新发生的利息。</p>
              <DebtAllocationFields v-model="parts" :plans="activeFormPlans" />
              <label class="debt-label">偿还未归计划欠款<input v-model="allocationUnplanned" aria-label="分配到未归计划欠款" inputmode="decimal" class="debt-input ledger-form-control" placeholder="0.00"></label>
              <p :class="uiMutedBody">分配合计 ¥{{ partSummary }}</p>
            </template>
          </template>
          <template v-if="dialog === 'interest'">
            <p :class="uiMutedBody">{{ targetedPlan?.name }}：登记实际已经入账的利息。预计未来利息不在这里登记。</p>
            <label class="debt-label">本次入账利息<input v-model="interestForm.amount" aria-label="本次入账利息" inputmode="decimal" class="debt-input ledger-form-control" placeholder="0.00"></label>
            <label class="debt-label">入账时间<input v-model="interestForm.occurred_at" aria-label="入账时间" type="datetime-local" class="debt-input ledger-form-control"></label>
          </template>
          <template v-if="dialog === 'reverse' && actionOperation">
            <p class="text-sm leading-relaxed">将撤销“{{ operationName(actionOperation.operation) }}”<span v-if="actionOperation.operation.amount"> ¥{{ formatDebtMoney(actionOperation.operation.amount) }}</span>。</p>
            <div class="debt-warning finance-notice is-warning text-sm leading-relaxed">付款的有效后续分配会一起撤销。系统按原实际影响反向处理，并保留凭证；之后的其他交易不会被覆盖。建立计划仍有有效后续操作时，撤销会被拒绝。</div>
            <p class="break-all text-xs text-(--ledger-text-secondary)">凭证号 {{ actionOperation.operation.id }}</p>
          </template>
        </fieldset>
      </form>
      <template #footer>
        <div v-if="dialog === 'payment'" class="debt-allocation-summary" aria-live="polite" aria-atomic="true"><span>分配合计 <strong class="font-nums">{{ partSummary === '金额待核对' ? partSummary : `¥${partSummary}` }}</strong></span><span>差额 <strong class="font-nums" :class="{ 'text-danger': allocationDifference !== 0 }">{{ allocationDifference === null ? '待核对' : `${allocationDifference < 0 ? '−' : ''}¥${formatDebtMoney(Math.abs(allocationDifference) / 100)}` }}</strong></span></div>
        <button class="debt-secondary finance-button is-subtle" :disabled="saving" @click="closeDialog">{{ pending ? '关闭并保留待确认请求' : '取消' }}</button>
        <button :aria-busy="saving" class="debt-primary finance-button is-primary" :class="{ 'debt-danger': dialog === 'reverse' }" type="submit" form="debt-action-form"
          :disabled="!canWrite || !paymentReady || allocationLoading || (dialog === 'allocation' && (!allocationReady || availableCents === null))">
          {{ saving ? '正在确认…' : dialog === 'reverse' ? '确认撤销' : dialog === 'plan' ? '保存计划' : dialog === 'payment' ? '确认付款' : dialog === 'interest' ? '确认入账' : '确认分配' }}
        </button>
      </template>
    </DebtModal>
  </component>
</template>

<style scoped>
.debt-workspace { min-width:0; color:var(--ledger-text); overflow-wrap:anywhere; }
.debt-panel { min-width:0; }
.debt-caption { font-size:13px; line-height:1.6; color:var(--ledger-text-secondary); }
.debt-label { display:flex; min-width:0; flex-direction:column; gap:7px; font-size:12px; font-weight:500; color:var(--ledger-text-secondary); }
.debt-input { min-height:46px; width:100%; padding:8px 12px; font-size:16px; }
.debt-primary.debt-danger { border-color:var(--ledger-error-line); background:var(--ledger-error-surface); color:var(--ledger-error-text); }
.debt-primary.debt-danger:disabled { border-color:var(--ledger-line-subtle); background:var(--ledger-surface-subtle); color:var(--ledger-text-disabled); }
.debt-text-button { display:inline-flex; min-height:var(--ledger-control-height); max-width:100%; align-items:center; font-weight:500; color:var(--ledger-link); overflow-wrap:anywhere; }
.debt-text-button:not(:disabled):hover { text-decoration:underline; color:var(--ledger-action-hover); }
.debt-text-button:not(:disabled):active { color:var(--ledger-action-pressed); }
.debt-text-button:disabled { color:var(--ledger-text-disabled); }
.debt-warning { padding:14px; font-size:13px; line-height:1.6; }
.debt-plan-card { container:plan / inline-size; }
.debt-plan-card h3 { font-size:15px; font-weight:600; }
.debt-plan-card .grid > div { min-width:0; }
.debt-plan-card .grid p.font-nums { font-size:20px; font-weight:600; }
.debt-workspace .font-nums,.debt-receipt-content .font-nums,#debt-action-form .font-nums,.debt-allocation-summary .font-nums { min-width:0; overflow-wrap:anywhere; }
.debt-receipt-content,#debt-action-form { min-width:0; overflow-wrap:anywhere; }
.debt-operation-amount { max-width:45%; min-width:0; text-align:right; }
.debt-scope { flex:1; min-width:0; }
.debt-scope > span { display:block; margin-bottom:5px; }
.debt-caption-sub { font-size:11px; }
.debt-paid-inline { margin:10px 0 0; display:flex; flex-wrap:wrap; gap:4px; align-items:baseline; font-size:13px; color:var(--ledger-text-secondary); }
.debt-paid-inline strong { color:var(--ledger-text); font-weight:550; }
.debt-balance-total { max-width:100%; overflow-wrap:anywhere; font-size:clamp(20px,3vw,28px); font-weight:600; line-height:1.3; }
.debt-balance-track { display:flex; height:10px; margin:14px 0 12px; border-radius:99px; overflow:hidden; background:var(--ledger-line); }
.debt-balance-segment { display:block; height:100%; }
.debt-balance-segment.is-principal { background:var(--ledger-series-1); }
.debt-balance-segment.is-interest { background:var(--ledger-series-2); }
.debt-balance-segment.is-unplanned { background:var(--ledger-series-3); }
.debt-balance-legend { display:flex; flex-wrap:wrap; gap:8px 20px; margin:0; padding:0; list-style:none; }
.debt-legend-item { display:flex; align-items:center; gap:7px; min-width:0; max-width:100%; font-size:12px; color:var(--ledger-text-secondary); overflow-wrap:anywhere; }
.debt-legend-dot { flex:none; width:9px; height:9px; border-radius:3px; }
.debt-legend-dot.is-principal { background:var(--ledger-series-1); }
.debt-legend-dot.is-interest { background:var(--ledger-series-2); }
.debt-legend-dot.is-unplanned { background:var(--ledger-series-3); }
.debt-legend-amount { color:var(--ledger-text); font-weight:550; }
.debt-balance-raw { display:grid; gap:8px; margin:14px 0 0; padding:0; list-style:none; font-size:12px; color:var(--ledger-text-secondary); }
.debt-balance-raw li { display:flex; flex-wrap:wrap; gap:6px; justify-content:space-between; min-width:0; overflow-wrap:anywhere; }
.debt-balance-raw strong { color:var(--ledger-text); font-weight:550; }
.debt-balance-notice { margin-top:12px; overflow-wrap:anywhere; }
.debt-balance-explainer { font-size:12px; color:var(--ledger-text-secondary); max-width:100%; }
.debt-balance-explainer summary { min-height:var(--ledger-control-height); display:flex; align-items:center; cursor:pointer; list-style:none; }
.debt-balance-explainer summary::-webkit-details-marker { display:none; }
.debt-balance-explainer summary::after { content:'＋'; margin-inline-start:6px; }
.debt-balance-explainer[open] summary::after { content:'−'; }
.debt-balance-explainer p { max-width:520px; padding:12px 0; line-height:1.8; }
.debt-allocation-summary { flex:1 0 100%; min-width:0; display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px 16px; font-size:12px; color:var(--ledger-text-secondary); }
.debt-allocation-summary > span { min-width:0; max-width:100%; overflow-wrap:anywhere; }
.debt-allocation-summary strong { margin-left:4px; color:var(--ledger-text); font-weight:550; }
.debt-allocation-summary strong.text-danger { color:var(--ledger-error-text); }
@container plan (max-width:19rem) { .debt-plan-card > .grid { grid-template-columns:minmax(0,1fr); } }
</style>
