<script setup lang="ts">
import { accountTypes, getDefaultAccountIcon as getAccountIcon } from '../metadata'
import {
  uiFinanceIconButton,
  uiRowGap2,
  uiFinanceField,
  uiFinanceInput,
  uiFinanceMuted,
  uiFinanceButton,
  uiFinancePrimaryButton,
  uiFinanceDangerButton
} from '@/design-system/uiClasses'
import { warningClass } from '@/design-system/formStyles'
import { retryWithFocus } from '@/design-system/retryFocus'
import { continuityName, runContinuity } from '@/design-system/continuity'
import FinancePage from '@/design-system/components/FinancePage.vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ContinuityLink from '@/platform/router/ContinuityLink.vue'
import { ref, computed, nextTick, onBeforeUnmount, watch } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import UForm from '@nuxt/ui/components/Form.vue'
import { accountApi, isDebtAccount, type Account, type CreateAccountParams, type AccountType } from '../api'
import { Plus, ChevronDown, Trash2, Archive, Wallet, ArchiveRestore, Pen, ChevronRight, CreditCard, ScrollText } from '@lucide/vue'
import { useRouter, useRoute } from 'vue-router'
import { accountSummaryTotals } from '../accountSummary'

const router = useRouter()
const route = useRoute()
import { toast } from '@/composables/useToast'
import AccountAdjustmentDialog from '../components/AccountAdjustmentDialog.vue'
import { canAdjust } from '../accountAdjustment'
import AccountCard from '../components/AccountCard.vue'
import AccountOverview from '../components/AccountOverview.vue'
import { NetWorthPanel } from '@/modules/net-worth'
import AccountChoices from '../components/AccountChoices.vue'
import AccountIconPicker from '../components/AccountIconPicker.vue'
import AccountLedger from '../components/AccountLedger.vue'
import ColorPicker from '@/design-system/components/ColorPicker.vue'
import { useAccountLogs } from '../useAccountLogs'
import { balancePresentation } from '../accountPresentation'
import ActionMenu from '@/design-system/components/ActionMenu.vue'
import { useAccounts } from '../queries'
import { accountCommands } from '../commands'
import { createFormSubmission } from '@/utils/formSubmission'
import { liabilityQueries } from '@/modules/liabilities'
import { useQueryIdentity } from '@/platform/query'
import { debtCents } from '@/utils/debtAmounts'
import { useAccountCreation } from '../accountCreation'
import { accountCreateFormSchema, accountEditFormSchema, type AccountFormState } from '../accountFormSchema'

const supportsManagedDebt = ref(false)
const debtCapabilityError = ref('')
const queryIdentity = useQueryIdentity()
const debtCapabilityQuery = useQuery(computed(() => liabilityQueries.capabilities(queryIdentity.value)))

watch([debtCapabilityQuery.data, debtCapabilityQuery.isError], ([caps, failed]) => {
  supportsManagedDebt.value = !failed && caps?.contract_version === 1 && caps.multiple_plans === true &&
    caps.explicit_allocation === true && caps.reversal === true && caps.managed_accounts === 'new_accounts_only'
  debtCapabilityError.value = failed ? '多分期能力暂未确认，可重试；旧模式账户继续可用。' : ''
}, { immediate: true, flush: 'sync' })

const accountsQuery = useAccounts(true)
const accounts = computed(() => accountsQuery.data.value?.list.filter(account => !account.is_archived) ?? [])
const archivedAccounts = computed(() => accountsQuery.data.value?.list.filter(account => account.is_archived) ?? [])
const totals = computed(() => accountsQuery.data.value ? accountSummaryTotals(accountsQuery.data.value) : null)
const totalAssets = computed(() => totals.value?.totalAssets ?? 0)
const totalLiabilities = computed(() => totals.value?.totalLiabilities ?? 0)
const showArchived = ref(false)
const loading = computed(() => accountsQuery.isPending.value || accountsQuery.isFetching.value)
const awaitingIdentity = computed(() => accountsQuery.isPending.value && accountsQuery.fetchStatus.value === 'idle')
const loadError = computed(() => accountsQuery.isError.value ? '账户加载失败，请检查网络后重试。' : '')
const hasLoaded = computed(() => accountsQuery.data.value !== undefined)

const showDialog = ref(false)
const editingAccount = ref<Account | null>(null)
const formSubmission = createFormSubmission()
const accountCreation = useAccountCreation()
const saving = computed(() => formSubmission.saving.value || accountCreation.saving.value)
const showDeleteModal = ref(false)
const deletingId = ref<string | null>(null)
const deleting = ref(false)
const deleteError = ref('')
const deletingAccountName = computed(() => accountsQuery.data.value?.list.find(account => account.id === deletingId.value)?.name || '所选账户')
const dialogTrigger = ref<HTMLElement | null>(null)
const deleteTrigger = ref<HTMLElement | null>(null)
const pageHeading = ref<HTMLElement | null>(null)
const accountContent = ref<HTMLElement | null>(null)

const form = ref<AccountFormState>({
  name: '',
  type: 'cash',
  icon: '',
  color: '#3B82F6',
  initial_balance: '0',
  debt_tracking_mode: 'legacy' as 'legacy' | 'managed',
})

const colorOptions = [
  '#EF4444', '#F97316', '#F59E0B', '#84CC16', '#10B981',
  '#06B6D4', '#3B82F6', '#6366F1', '#8B5CF6', '#EC4899',
  '#1677FF', '#07C160', '#1F2937', '#4B5563'
]
// An existing custom color stays selectable even after trying a preset.
const accountColorOptions = computed(() => {
  const original = editingAccount.value?.color
  return original && !colorOptions.some(color => color.toLowerCase() === original.toLowerCase())
    ? [original, ...colorOptions] : colorOptions
})


const netAssets = computed(() => totalAssets.value - totalLiabilities.value)
const formSchema = computed(() => editingAccount.value || accountCreation.pending.value
  ? accountEditFormSchema : accountCreateFormSchema)

async function focusFirstFormError() {
  await nextTick()
  document.getElementById('account-form')?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
}

const isFormValid = computed(() => {
  if (!editingAccount.value) {
    if (!accountCreation.ready.value || accountCreation.terminal.value) return false
    if (accountCreation.pending.value) return true
  }
  if (!editingAccount.value && form.value.debt_tracking_mode === 'managed' && isDebtAccount(form.value.type)) {
    if (!supportsManagedDebt.value) return false
    try { debtCents(String(form.value.initial_balance)) } catch { return false }
  }
  return form.value.name.trim() !== ''
})

const loadDebtCapability = () => debtCapabilityQuery.refetch()

onBeforeUnmount(() => {
  formSubmission.reset()
})

const loadAccounts = () => accountsQuery.refetch()
watch(hasLoaded, (loaded, previous) => {
  if (loaded && !previous && archivedAccounts.value.some(account => account.id === route.query.account_id)) showArchived.value = true
}, { immediate: true, flush: 'sync' })

function formatMoney(value: number) {
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}


async function openCreate(event?: Event) {
  if (event?.currentTarget instanceof HTMLElement) dialogTrigger.value = event.currentTarget
  formSubmission.reset()
  editingAccount.value = null
  const defaultType = accountTypes[0]
  form.value = { 
    name: '', 
    type: 'cash', 
    icon: defaultType.icon,
    color: '#3B82F6',
    initial_balance: '0',
    debt_tracking_mode: 'legacy',
  }
  showDialog.value = true
  if (await accountCreation.restore()) {
    const original = accountCreation.pending.value?.payload
    if (original) {
      form.value = {
        name: original.name, type: original.type, icon: original.icon || getAccountIcon(original.type),
        color: original.color || '#3B82F6', initial_balance: String(original.initial_balance),
        debt_tracking_mode: original.debt_tracking_mode || 'legacy',
      }
    }
  }
}

function openEdit(account: Account, event?: Event) {
  if (event?.currentTarget instanceof HTMLElement) dialogTrigger.value = event.currentTarget
  formSubmission.reset()
  accountCreation.close()
  editingAccount.value = account
  form.value = {
    name: account.name,
    type: account.type,
    icon: account.icon || getAccountIcon(account.type),
    color: account.color || '#3B82F6',
    initial_balance: account.initial_balance.toString(),
    debt_tracking_mode: account.debt_tracking_mode ?? 'legacy',
  }
  showDialog.value = true
}

function closeDialog() {
  formSubmission.reset()
  accountCreation.close()
  showDialog.value = false
  editingAccount.value = null
}

async function submitForm() {
  if (saving.value || !isFormValid.value) return
  if (!editingAccount.value) {
    const outcome = await accountCreation.submit(() => {
      const params: CreateAccountParams = {
        name: form.value.name, type: form.value.type as AccountType,
        icon: form.value.icon, color: form.value.color,
        initial_balance: parseFloat(String(form.value.initial_balance)) || 0,
      }
      if (form.value.debt_tracking_mode === 'managed' && isDebtAccount(params.type)) {
        if (!supportsManagedDebt.value) throw Error('尚未确认后端多分期能力，请重试')
        params.debt_tracking_mode = 'managed'
        params.initial_balance = debtCents(String(form.value.initial_balance)) / 100
      }
      return params
    }, async params => {
      const created = await accountApi.create(params)
      if (typeof created?.id !== 'string' || !created.id.trim()) throw Error('账户创建响应缺少账户 ID，请使用原请求确认结果')
      return created
    })
    if (outcome) {
      toast.success('添加成功')
      closeDialog()
      if (outcome.payload.debt_tracking_mode === 'managed' && outcome.result.id) {
        void router.push({ path: '/reminders', query: { account_id: outcome.result.id } })
      }
    }
    return
  }
  const submission = formSubmission.begin()
  if (!submission) return
  const editingId = editingAccount.value?.id
  
  try {
    const params: CreateAccountParams = {
      name: form.value.name,
      type: form.value.type as AccountType,
      icon: form.value.icon,
      color: form.value.color,
      initial_balance: parseFloat(String(form.value.initial_balance)) || 0
    }
    
    if (editingId) {
      await accountCommands.update(editingId, {
        name: params.name,
        icon: params.icon,
        color: params.color
      })
      if (!submission.isCurrent()) return
      toast.success('修改成功')
    }
    
    closeDialog()
  } catch (e: any) {
    if (submission.isCurrent()) toast.error(e.message || '保存失败')
  } finally {
    submission.finish()
  }
}

function confirmDelete(id: string, event?: Event) {
  if (deleting.value) return
  if (event?.currentTarget instanceof HTMLElement) deleteTrigger.value = event.currentTarget
  deletingId.value = id
  deleteError.value = ''
  showDeleteModal.value = true
}

async function handleDelete() {
  if (!deletingId.value || deleting.value) return
  const targetId = deletingId.value
  const owner = { ...queryIdentity.value }
  deleting.value = true
  deleteError.value = ''
  try {
    await accountCommands.delete(targetId)
    if (JSON.stringify(owner) !== JSON.stringify(queryIdentity.value)) return
    showDeleteModal.value = false
    deletingId.value = null
    toast.success('删除成功')
  } catch (e: any) {
    if (JSON.stringify(owner) !== JSON.stringify(queryIdentity.value)) return
    const msg = e.message || ''
    if (msg.includes('non-zero balance') || msg.includes('history') || msg.includes('referenced')) {
      deleteError.value = '仅未使用且余额为零的账户可删除，有历史记录或关联记录请归档'
    } else {
      deleteError.value = msg || '删除失败，请重试'
    }
    toast.error(deleteError.value)
  } finally {
    deleting.value = false
  }
}

function closeDelete() {
  if (deleting.value) return
  showDeleteModal.value = false
  deletingId.value = null
  deleteError.value = ''
}

watch(() => queryIdentity.value.sessionGeneration, () => {
  showDeleteModal.value = false
  deletingId.value = null
  deleteError.value = ''
}, { flush: 'sync' })

async function toggleArchive(account: Account) {
  try {
    await accountCommands.archive(account.id, !account.is_archived)
    toast.success(account.is_archived ? '已恢复账户' : '已归档')
  } catch (e: any) {
    toast.error(e.message || '操作失败')
  }
}

const adjusting = ref<Account | null>(null)
watch(queryIdentity, () => { adjusting.value = null }, { flush: 'sync' })
function accountActions(account: Account) {
  return [
    { id: 'edit', label: '编辑', icon: Pen },
    ...(canAdjust(account) ? [{ id: 'adjust', label: '余额校准', icon: Wallet }] : []),
    { id: 'archive', label: account.is_archived ? '恢复' : '归档', icon: account.is_archived ? ArchiveRestore : Archive },
    { id: 'delete', label: '删除', icon: Trash2, danger: true },
  ]
}

function onAccountAction(action: string, account: Account) {
  // ActionMenu restores focus to its persistent trigger before emitting.
  const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
  if (action === 'edit') {
    dialogTrigger.value = trigger
    openEdit(account)
  } else if (action === 'adjust' && canAdjust(account)) {
    dialogTrigger.value = trigger
    adjusting.value = account
  } else if (action === 'archive') {
    void toggleArchive(account)
  } else if (action === 'delete') {
    deleteTrigger.value = trigger
    confirmDelete(account.id)
  }
}

const displayAccounts = computed(() => showArchived.value ? archivedAccounts.value : accounts.value)
const selectedAccount = computed(() => displayAccounts.value.find(a => a.id === route.query.account_id) || displayAccounts.value[0])
const selectedId = computed(() => selectedAccount.value?.id ?? null)
const selectedBalance = computed(() => balancePresentation(selectedAccount.value?.current_balance ?? 0, selectedAccount.value?.type))
const creditExcess = computed(() => {
  const account = selectedAccount.value
  if (account?.type !== 'credit' || account.credit_limit == null) return null
  const limit = Math.round(account.credit_limit * 100)
  const balance = Math.round(account.current_balance * 100)
  return limit > 0 && balance > limit ? (balance - limit) / 100 : null
})
const { logs, loading: logsLoading, loaded: logsLoaded, failed: logsFailed, failedPage, total: logsTotal, hasMore, reload: reloadLogs, retry: retryLogs, more: moreLogs } = useAccountLogs(selectedId)
const pickerOpen = ref(false)
const pickerTrigger = ref<HTMLElement | null>(null)
const accountSourceId = ref<string | null>(null)
const accountTargetId = ref<string | null>(null)
const accountTargetName = computed(() => accountTargetId.value ? continuityName('account-log', accountTargetId.value) : undefined)
let routeLeaving = false
const removeBeforeEach = typeof router.beforeEach === 'function'
  ? router.beforeEach(to => { if (to.path !== '/accounts') routeLeaving = true })
  : undefined
const removeAfterEach = typeof router.afterEach === 'function'
  ? router.afterEach((to, _from, failure) => {
    routeLeaving = failure ? router.currentRoute?.value?.path !== '/accounts' : to.path !== '/accounts'
  })
  : undefined
function isAccountsRouteActive() {
  if (routeLeaving) return false
  if (route.path && route.path !== '/accounts') return false
  if (typeof window !== 'undefined' && window.location.hash.startsWith('#/')) {
    return window.location.hash.slice(1).split('?')[0] === '/accounts'
  }
  return true
}
onBeforeUnmount(() => {
  routeLeaving = true
  removeBeforeEach?.()
  removeAfterEach?.()
})
watch(() => route.query.account_id, id => {
  if (!isAccountsRouteActive()) return
  if (archivedAccounts.value.some(a => a.id === id)) showArchived.value = true
  else if (accounts.value.some(a => a.id === id)) showArchived.value = false
})
watch([selectedId, hasLoaded], ([id, loaded]) => {
  if (loaded && isAccountsRouteActive() && route.query.account_id !== (id ?? undefined)) {
    void router.replace({ path: '/accounts', query: { ...route.query, account_id: id || undefined } })
  }
}, { flush: 'post' })
async function selectAccount(account: Account) {
  pickerOpen.value = false
  accountSourceId.value = account.id
  accountTargetId.value = account.id
  await nextTick()
  await runContinuity(async () => {
    accountSourceId.value = null
    if (!isAccountsRouteActive()) return
    await router.replace({ path: '/accounts', query: { ...route.query, account_id: account.id } })
    await nextTick()
  })
  accountTargetId.value = null
}
function openPicker(event: Event) {
  pickerTrigger.value = event.currentTarget as HTMLElement
  pickerOpen.value = true
}

</script>

<template>
  <FinancePage class="accounts-page" title="账户" :context="hasLoaded ? `${accounts.length} 个账户` : '尚未加载'" :continuity-name="continuityName('page', 'accounts')">
    <template #actions>
      <button type="button" aria-label="显示归档账户" :aria-pressed="showArchived" :class="uiFinanceIconButton" @click="showArchived = !showArchived"><Archive :size="19" aria-hidden="true" /></button>
      <button ref="pageHeading" v-if="!showArchived" type="button" aria-label="添加新账户" :class="uiFinanceIconButton" @click="openCreate($event)"><Plus :size="20" /></button>
    </template>

    <div ref="accountContent" class="wallet-content" tabindex="-1" role="region" aria-label="账户内容">
      <div v-if="loadError" role="alert" class="finance-notice is-error p-4 text-sm">
        <p>{{ loadError }}</p>
        <p v-if="hasLoaded" class="mt-1">以下账户和余额为上次成功加载的结果，尚未更新。</p>
        <button type="button" class="mt-3" :class="uiFinanceButton" aria-label="重新加载账户" :disabled="loading" :aria-busy="loading" @click="retryWithFocus($event, loadAccounts, () => accountContent)">{{ loading ? '正在加载账户…' : '重新加载账户' }}</button>
      </div>
      <p v-else-if="loading" role="status" class="wallet-load-status">
        {{ awaitingIdentity ? '正在确认当前用户，确认后加载账户…' : hasLoaded ? '账户更新中，以下暂时保留已加载的余额…' : '账户加载中…' }}
      </p>
      <AccountOverview v-if="hasLoaded" :net-assets="netAssets" :reported-net="accountsQuery.data.value?.net_assets" :total-assets="totalAssets"
        :total-liabilities="totalLiabilities" :has-archived="archivedAccounts.length > 0" />
      <div v-if="debtCapabilityError" role="status" :class="warningClass">{{ debtCapabilityError }} <button type="button" class="mt-2" :class="uiFinanceButton" aria-label="重试确认多分期能力" :disabled="debtCapabilityQuery.isFetching.value" :aria-busy="debtCapabilityQuery.isFetching.value" @click="loadDebtCapability">{{ debtCapabilityQuery.isFetching.value ? '正在确认…' : '重试' }}</button></div>
      <div class="wallet-workspace">
        <div v-if="selectedAccount" class="wallet-layout">
          <aside class="wallet-side" aria-label="当前账户">
            <AccountCard compact :name="selectedAccount.name" :type-label="accountTypes.find(t => t.value === selectedAccount.type)?.label || '其他账户'"
              :icon="selectedAccount.icon || getAccountIcon(selectedAccount.type)" :color="selectedAccount.color"
              :balance="formatMoney(selectedBalance.amount)" :balance-label="selectedBalance.label" :bank-card="['bank_card', 'savings', 'credit', 'prepaid'].includes(selectedAccount.type)">
              <template #identity><button type="button" class="wallet-card-name account-card-name" :aria-label="`切换账户，当前${selectedAccount.name}`" aria-haspopup="dialog" :aria-expanded="pickerOpen" @click="openPicker"><span>{{ selectedAccount.name }}</span><ChevronDown :size="14" aria-hidden="true" /></button></template>
              <template #actions><ActionMenu :label="`账户操作 ${selectedAccount.name}`" :actions="accountActions(selectedAccount)" @action="onAccountAction($event, selectedAccount)" /></template>
              <template v-if="isDebtAccount(selectedAccount.type)" #balance-action>
                <RouterLink :to="{ path: '/reminders', query: { account_id: selectedAccount.id } }" :aria-label="`管理负债 ${selectedAccount.name}`">管理负债<ChevronRight :size="14" aria-hidden="true" /></RouterLink>
              </template>
            </AccountCard>
            <p v-if="creditExcess" role="status" class="wallet-excess finance-notice is-warning">欠款超出信用额度 ¥{{ formatMoney(creditExcess) }}</p>
            <div class="wallet-account-links">
              <span v-if="selectedAccount.is_archived">已归档</span>
            </div>
            <div class="wallet-desktop-choices"><div class="wallet-choices-heading"><h2>{{ showArchived ? '已归档账户' : '我的账户' }}</h2><span>{{ displayAccounts.length }} 个</span></div>
              <div class="wallet-choice-scroll"><AccountChoices :key="String(showArchived)" :accounts="displayAccounts" :selected-id="selectedAccount.id" :transition-id="accountSourceId ?? undefined" @select="selectAccount" /></div>
            </div>
          </aside>
          <AccountLedger :key="selectedAccount.id" :logs="logs" :loading="logsLoading" :loaded="logsLoaded" :failed="logsFailed" :failed-page="failedPage" :total="logsTotal" :has-more="hasMore" :account-type="selectedAccount.type" :account-name="selectedAccount.name" :continuity-name="accountTargetName" @refresh="reloadLogs" @retry="retryLogs" @more="moreLogs" />
        </div>
        <!-- Empty State -->
        <div v-else-if="hasLoaded && !loading && !loadError" class="wallet-empty">
          <div class="wallet-empty-icon" aria-hidden="true">
            <Archive v-if="showArchived" :size="24" stroke-width="1.5" />
            <Wallet v-else :size="24" stroke-width="1.5" />
          </div>
          <h3>{{ showArchived ? '暂无归档账户' : '开始管理您的资产' }}</h3>
          <p>{{ showArchived ? '归档的账户会显示在这里' : '添加银行卡、支付宝、微信等账户，轻松追踪每一笔收支' }}</p>
          <button
            v-if="!showArchived"
            :class="uiFinancePrimaryButton"
            @click="openCreate($event)"
          >
            <span :class="uiRowGap2">
              <Plus :size="18" />
              添加第一张卡
            </span>
          </button>
          <button
            v-else
            :class="uiFinanceButton"
            @click="showArchived = false"
          >
            返回钱包
          </button>
        </div>
        <div class="wallet-utilities"><RouterLink to="/reminders"><CreditCard :size="15" aria-hidden="true" />全部负债</RouterLink><ContinuityLink :continuity-name="continuityName('account-log', 'all')" to="/account-logs"><ScrollText :size="15" aria-hidden="true" />所有账户流水</ContinuityLink></div>
      </div>
      <NetWorthPanel v-if="hasLoaded" />
    </div>
    <AccountAdjustmentDialog v-if="adjusting" :account="adjusting" :trigger="dialogTrigger"
      @close="adjusting = null" @saved="adjusting = null; toast.success('余额校准已确认')" />
    <AppDialog v-if="pickerOpen" title="切换账户" sheet initial-focus="[aria-pressed=true]" :return-focus="pickerTrigger" :fallback-focus="pageHeading" @close="pickerOpen = false">
      <AccountChoices class="account-switcher" :accounts="displayAccounts" :selected-id="selectedAccount?.id" searchable reveal-selected :transition-id="accountSourceId ?? undefined" @select="selectAccount" />
    </AppDialog>

    <AppDialog v-if="showDialog" :title="editingAccount ? '编辑卡片' : '添加新卡'" :busy="saving" sheet :return-focus="dialogTrigger" :fallback-focus="pageHeading" @close="closeDialog">
      <p v-if="!editingAccount && accountCreation.error.value" role="alert" :class="warningClass">{{ accountCreation.error.value }}</p>
      <p v-if="!editingAccount && !accountCreation.ready.value && !accountCreation.error.value" role="status">正在恢复账户创建记录…</p>
      <UForm id="account-form" v-slot="{ errors }" :state="form" :schema="formSchema" :transform="false" :loading-auto="false" class="account-form" novalidate @submit="submitForm" @error="focusFirstFormError">
        <fieldset class="contents" :disabled="!editingAccount && accountCreation.locked.value">
        <div class="account-editor-preview">
        <AccountCard compact :name="form.name || '卡片名称'" :type-label="accountTypes.find(t => t.value === form.type)?.label || '账户类型'"
          :icon="form.icon || getAccountIcon(form.type)" :color="form.color"
          :balance="editingAccount ? formatMoney(balancePresentation(editingAccount.current_balance, editingAccount.type).amount) : String(form.initial_balance || '0.00')"
          :balance-label="editingAccount ? balancePresentation(editingAccount.current_balance, editingAccount.type).label : '初始余额'" :interactive="false"
          :bank-card="['bank_card', 'savings', 'credit', 'prepaid'].includes(form.type)" />
        </div>
        <div class="account-editor-fields">
        <label :class="uiFinanceField">
          <span>卡片名称</span>
          <input v-model="form.name" name="name" type="text" autocomplete="off" placeholder="例如：招商银行" :class="uiFinanceInput" :aria-invalid="errors.some(error => error.name === 'name') || undefined" :aria-describedby="errors.some(error => error.name === 'name') ? 'account-form-error-name' : undefined" required />
        </label>
        <div v-if="!editingAccount" class="finance-form-grid">
          <label :class="uiFinanceField">
            <span>账户类型</span>
            <span class="account-select-wrap">
              <select v-model="form.type" name="type" aria-label="账户类型" class="finance-input account-select">
                <option v-for="t in accountTypes" :key="t.value" :value="t.value">{{ t.label }}</option>
              </select>
              <ChevronDown :size="17" aria-hidden="true" />
            </span>
          </label>
          <label :class="uiFinanceField">
            <span>初始余额</span>
            <span class="account-balance-wrap"><span aria-hidden="true">¥</span><input v-model="form.initial_balance" name="initial_balance" type="number" step="0.01" inputmode="decimal" placeholder="0.00" class="finance-input account-balance-input" :aria-invalid="errors.some(error => error.name === 'initial_balance') || undefined" :aria-describedby="errors.some(error => error.name === 'initial_balance') ? 'account-form-error-initial_balance' : undefined" /></span>
          </label>
        </div>
        <label v-if="!editingAccount && isDebtAccount(form.type) && supportsManagedDebt" :class="uiFinanceField">
          <span>负债管理方式</span>
          <span class="account-select-wrap">
            <select v-model="form.debt_tracking_mode" name="debt_tracking_mode" aria-label="负债管理方式" class="finance-input account-select">
              <option value="legacy">旧模式（保持现有还款方式）</option>
              <option value="managed">多分期（分别跟踪本金与利息）</option>
            </select>
            <ChevronDown :size="17" aria-hidden="true" />
          </span>
          <small :class="uiFinanceMuted">仅新账户可选择；已有账户与历史还款不自动转换或重算。</small>
        </label>
        <div :class="uiFinanceField">
          <span>图标</span>
          <AccountIconPicker v-model="form.icon" />
        </div>
        <p v-for="(error, index) in errors" :id="`account-form-error-${error.name || index}`" :key="`${error.name}-${index}`" role="alert" :class="warningClass">{{ error.message }}</p>
        </div>
        <ColorPicker v-model="form.color" :colors="accountColorOptions" label="卡片颜色" class="account-colors" />
        </fieldset>
      </UForm>
      <template #footer>
        <button type="button" :class="uiFinanceButton" :disabled="saving" @click="closeDialog">取消</button>
        <button v-if="!editingAccount && accountCreation.terminal.value" type="button" :class="uiFinancePrimaryButton" :disabled="saving" @click="accountCreation.finishConfirmation() && closeDialog()">结束本次确认</button>
        <button :aria-busy="saving" v-else type="submit" form="account-form" :class="uiFinancePrimaryButton" :disabled="saving || !isFormValid">{{ saving ? '保存中…' : !editingAccount && accountCreation.pending.value ? '使用原请求确认结果' : '保存卡片' }}</button>
      </template>
    </AppDialog>

    <AppDialog v-if="showDeleteModal" title="确认销户" :busy="deleting" :return-focus="deleteTrigger" :fallback-focus="pageHeading" @close="closeDelete">
      <p class="mb-3 font-medium break-all">{{ deletingAccountName }}</p>
      <p :class="uiFinanceMuted">仅未使用且余额为零的账户可删除。有历史交易或关联记录的账户，请归档保留记录。</p>
      <p v-if="deleting" role="status" :class="uiFinanceMuted">销户请求已发出，正在等待结果；完成前暂不能关闭此确认。</p>
      <p v-if="deleteError" role="alert" :class="warningClass">{{ deleteError }}</p>
      <template #footer>
        <button type="button" :class="uiFinanceButton" :disabled="deleting" @click="closeDelete">取消</button>
        <button :aria-busy="deleting" type="button" :class="uiFinanceDangerButton" :disabled="deleting" @click="handleDelete">{{ deleting ? '销户中…' : '销户' }}</button>
      </template>
    </AppDialog>
  </FinancePage>
</template>

<style src="../components/account-dialogs.css"></style>
<style scoped>
.wallet-excess { padding:10px 12px; overflow-wrap:anywhere; font-size:13px; font-variant-numeric:tabular-nums; }
/* B: one account scope, adapted to the available pane rather than device names. */
.accounts-page :deep(.finance-title-line) { display:flex; align-items:baseline; gap:10px; }
.accounts-page :deep(.finance-context) { margin:0; font-size:12px; }
.accounts-page :deep(.finance-head-actions) { gap:2px; padding:3px; border:1px solid var(--ledger-line); border-radius:16px; background:var(--ledger-surface-raised); }
.accounts-page :deep(.finance-head-actions .finance-icon-button) { background:transparent; border-color:transparent; border-radius:12px; }
.accounts-page :deep(.finance-head-actions .finance-icon-button[aria-pressed="true"]) { color:var(--ledger-selection-text); border-color:var(--ledger-selected-control); background:var(--ledger-selection); }
.wallet-load-status { color:var(--ledger-text-secondary); text-align:center; font-size:13px; line-height:1.65; }
.wallet-content { display:grid; gap:20px; container:account-wallet / inline-size; }
.wallet-workspace { min-width:0; border:1px solid var(--ledger-line); border-radius:var(--ledger-card-radius); background:var(--ledger-surface); box-shadow:var(--ledger-shadow-card); overflow:clip; }
.wallet-layout { display:grid; grid-template-columns:308px minmax(0,1fr); align-items:stretch; }
.wallet-side { min-width:0; padding:18px; background:var(--ledger-surface-subtle); border-right:1px solid var(--ledger-divider); }
.wallet-layout :deep(.account-ledger) { border:0; border-radius:0; background:transparent; }
.wallet-layout :deep(.ledger-date-group>h3) { font-size:12px; font-weight:500; }
.wallet-layout :deep(.ledger-row strong) { font-size:14px; }
.wallet-layout :deep(.ledger-row small) { font-size:12px; }
.wallet-card-name { display:flex; align-items:center; gap:5px; width:100%; min-height:44px; border-radius:6px; text-align:left; font-size:14px; font-weight:550; line-height:1.4; color:var(--ledger-text); }
.wallet-card-name[aria-expanded="true"] { color:var(--ledger-link); }
.wallet-card-name span { min-width:0; overflow-wrap:anywhere; }.wallet-card-name svg { flex:none; }
.wallet-account-links { display:flex; justify-content:flex-end; align-items:center; gap:12px; padding-top:8px; font-size:12px; color:var(--ledger-text-secondary); }
.wallet-account-links:empty { display:none; }
.wallet-desktop-choices { margin-top:22px; min-width:0; }
.wallet-choices-heading { display:flex; align-items:center; justify-content:space-between; padding:0 5px 9px; font-size:12px; color:var(--ledger-text-secondary); }
.wallet-choice-scroll { max-height:min(400px,48dvh); overflow:auto; overscroll-behavior-y:contain; scrollbar-width:thin; scrollbar-color:var(--ledger-scroll-thumb) transparent; scroll-padding:6px; padding:6px; margin:-6px; }
.wallet-utilities { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:4px 22px; padding:4px 20px; border-top:1px solid var(--ledger-divider); color:var(--ledger-text-secondary); font-size:12px; }
.wallet-utilities a { display:inline-flex; align-items:center; gap:6px; min-height:44px; border-radius:6px; }
.wallet-empty { display:flex; flex-direction:column; align-items:center; gap:12px; padding:40px 24px; text-align:center; }
.wallet-empty-icon { display:grid; place-items:center; width:48px; height:48px; border-radius:14px; background:var(--ledger-surface-subtle); color:var(--ledger-text-secondary); }
.wallet-empty h3 { font-size:16px; font-weight:600; color:var(--ledger-text); }
.wallet-empty p { max-width:32ch; font-size:13px; line-height:1.6; color:var(--ledger-text-secondary); }
.wallet-empty button { margin-top:6px; }
@media(hover:hover) and (pointer:fine) {
 .accounts-page :deep(.finance-head-actions .finance-icon-button:not([aria-pressed="true"]):not(:disabled):hover) { background:var(--ledger-action-subtle); }
 .wallet-card-name:hover,.wallet-utilities a:hover { color:var(--ledger-link); }
}
@container account-wallet (600px <= width < 740px) {
 .wallet-layout { grid-template-columns:minmax(0,1fr); }
 .wallet-side { display:grid; grid-template-columns:minmax(0,280px) minmax(0,1fr); align-items:start; gap:0 24px; padding:20px; border-right:0; border-bottom:1px solid var(--ledger-divider); }
 .wallet-side>.account-card { grid-column:1; grid-row:1; }
 .wallet-account-links { grid-column:1; grid-row:2; }
 .wallet-desktop-choices { grid-column:2; grid-row:1 / span 2; margin-top:0; }
 .wallet-choice-scroll { max-height:284px; }
}
@container account-wallet (width < 600px) {
 .wallet-workspace { border:0; border-radius:0; background:transparent; box-shadow:none; overflow:visible; }
 .wallet-layout { grid-template-columns:minmax(0,1fr); gap:20px; }
 .wallet-side { padding:0; border:0; background:transparent; width:100%; max-width:340px; margin-inline:auto; }
 .wallet-desktop-choices { display:none; }
 .wallet-layout :deep(.account-ledger) { border:1px solid var(--ledger-line); border-radius:var(--ledger-card-radius); background:var(--ledger-surface); }
 .wallet-utilities { justify-content:center; gap:6px 24px; padding:8px 0 0; margin-top:12px; border-top:0; }
}
@media(max-width:767px) {
 .accounts-page :deep(.finance-page-head) { gap:10px; margin-bottom:16px; }
}
</style>
