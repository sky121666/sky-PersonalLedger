<script setup lang="ts">
import {
  uiControlBounds,
  uiWrappingRow,
  uiCaptionBelow,
  uiRetryButton,
  uiSoftPanel,
  uiQuietCaptionEnd,
  uiCardHeading,
  uiRowGap3,
  uiStrongText,
  uiMutedIconButton,
  uiQuietText,
  uiSoftBadge,
  uiUpperCaption,
  uiQuietCaption,
  uiEmptySymbol,
  uiPrimaryButton,
  uiPlainFieldset,
  uiQuietHint,
  uiBoldFieldPrefix,
  uiItalicCaption,
  uiPrimaryBusyButton,
  uiFieldHint,
  uiSmallFieldPrefix,
  uiMoneyLeadingInput
} from '@/design-system/uiClasses'
import { buttonOutlineClass, deleteIconClass, inputSolidClass, warningClass, panelClass, inputWashedClass, inputLeadingClass, buttonDangerClass, captionClass, inputSelectClass } from '@/design-system/formStyles'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { retryWithFocus } from '@/design-system/retryFocus'
import { ref, shallowRef, onBeforeUnmount, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeft, Plus, Trash2, Edit2, Bell, BellOff, Calendar, CalendarArrowDown, CreditCard, Home, Car, Wallet, Target, Banknote, Paperclip, CircleCheck } from '@lucide/vue'
import { deleteRemovedAttachments, FileUpload } from '@/modules/transactions'
import { calendarFile, calendarPreview, downloadCalendar } from '../reminderCalendar'
import { currentQueryIdentity } from '@/platform/query'
import { useReminderReads } from '../queries'
import { reminderCommands } from '../commands'
import type { Reminder, CreateReminderParams, LoanType, PrincipalSpendingMode, InterestSpendingMode, ReminderPaymentPolicy } from '../reminderApi'
import { isDebtAccount } from '@/modules/accounts'
import { toast } from '@/composables/useToast'
import { createFormSubmission } from '@/utils/formSubmission'
import { integerError, moneyError, useLiabilityForm } from '../useLiabilityForm'
import { clearPendingRepayment, createPendingRepayment, isDefinitiveRepaymentRejection, pendingRepaymentMessage, readPendingRepayment, startPendingRepaymentAttempt, type PendingRepayment } from '../pendingRepayment'

const props = defineProps<{ embedded?: boolean; active?: boolean }>()
const router = useRouter()
const route = useRoute()
const dialogTrigger = ref<HTMLElement | null>(null)
const dialogFallback = ref<HTMLElement | null>(null)
const contentRegion = ref<HTMLElement | null>(null)
const saveError = ref('')
const deleteError = ref('')
const toggleError = ref('')
const toggling = ref(new Set<string>())
function captureDialogTrigger(event?: Event) {
  if (typeof document === 'undefined') return
  dialogTrigger.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : document.activeElement as HTMLElement | null
}


const reads = useReminderReads()
const accountScope = computed(() => typeof route.query.account_id === 'string' ? route.query.account_id : '')
const reminders = computed(() => (reads.data.value?.reminders ?? []).filter(reminder => !accountScope.value || reminder.account_id === accountScope.value))
const accounts = computed(() => reads.data.value?.accounts ?? [])
const scopeName = computed(() => accounts.value.find(account => account.id === accountScope.value)?.name || '指定账户')
const debtSummary = computed(() => accountScope.value ? null : reads.data.value?.summary ?? null)
const recordedInterest = computed(() => reminders.value.reduce((sum, reminder) => sum + Math.round(reminder.interest_paid * 100), 0) / 100)
const loading = reads.isFetching
const hasLoaded = reads.hasLoaded
const loadError = computed(() => reads.error.value?.message ?? '')

const calendar = shallowRef<{
  loan: Reminder
  preview: NonNullable<ReturnType<typeof calendarPreview>>
  identity: ReturnType<typeof currentQueryIdentity>
} | null>(null)

function openCalendar(loan: Reminder, event: Event) {
  const preview = calendarPreview(loan)
  if (!preview || calendar.value) return
  captureDialogTrigger(event)
  calendar.value = { loan, preview, identity: currentQueryIdentity() }
}

function saveCalendar() {
  const request = calendar.value
  if (!request) return
  calendar.value = null
  const { loan, preview, identity } = request
  const current = currentQueryIdentity()
  const latest = calendarPreview(loan)
  if (identity.userId == null || current.userId !== identity.userId ||
    current.sessionGeneration !== identity.sessionGeneration || !reminders.value.includes(loan) ||
    loading.value || loadError.value || latest?.date !== preview.date || latest.days !== preview.days) {
    toast.error('提醒状态已变化，请刷新后重试')
    return
  }
  try {
    downloadCalendar(calendarFile(loan.id, preview))
  } catch {
    toast.error('无法下载日历文件，请重试')
  }
}

const loanTypes: { value: LoanType; label: string; icon: any; color: string }[] = [
  { value: 'credit_card', label: '信用卡', icon: CreditCard, color: '#3B82F6' },
  { value: 'mortgage', label: '房贷', icon: Home, color: '#10B981' },
  { value: 'car_loan', label: '车贷', icon: Car, color: '#F59E0B' },
  { value: 'consumer_loan', label: '消费贷', icon: Wallet, color: '#8B5CF6' },
  { value: 'other', label: '其他', icon: Banknote, color: '#6B7280' }
]

const defaultForm = (): CreateReminderParams => ({
  name: '',
  account_id: undefined,
  loan_type: 'credit_card',
  payment_day: 1,
  billing_day: undefined,
  advance_days: 3,
  amount: undefined,
  principal: undefined,
  current_balance: undefined,
  interest_rate: undefined,
  total_interest: undefined,
  start_date: undefined,
  target_date: undefined,
  color: '#3B82F6',
  remark: '',
  evidence: ''
})

const showDialog = ref(false)
const editingReminder = ref<Reminder | null>(null)
const originalEvidence = ref('')
type OptionalReminderNumber = 'billing_day' | 'principal' | 'current_balance' | 'amount'
type ReminderForm = Omit<CreateReminderParams, OptionalReminderNumber> & { [Field in OptionalReminderNumber]?: number | '' }
const form = ref<ReminderForm>(defaultForm())
const formSubmission = createFormSubmission()
const saving = formSubmission.saving
const attachmentsUploading = ref(false)
const editorValidation = useLiabilityForm('reminder-editor-form')
const paymentValidation = useLiabilityForm('reminder-payment-form')
const accountFields = ['name', 'payment_day', 'billing_day', 'current_balance', 'interest_rate', 'color'] as const
type AccountField = typeof accountFields[number]
let automaticAccountValues: Partial<Record<AccountField, CreateReminderParams[AccountField]>> = {}
const editedAccountFields = new Set<AccountField>()

const showPaymentDialog = ref(false)
const payingReminder = ref<Reminder | null>(null)
const paymentAmount = ref<number>(0)
const paymentPrincipal = ref<number>(0)
const paymentInterest = ref<number>(0)
const paymentAccountId = ref<string>('')
const paymentPrincipalMode = ref<PrincipalSpendingMode | ''>('')
const paymentInterestMode = ref<InterestSpendingMode>('new_expense')
const paymentInterestConfirmed = ref(false)
const paymentSubmission = createFormSubmission()
const paying = paymentSubmission.saving
const paymentError = ref('')
type PaymentPayload = { amount: number; accountId: string; principal: number; interest: number; policy?: ReminderPaymentPolicy }
const pendingPayment = ref<PendingRepayment<PaymentPayload> | null>(null)
const paymentSpendingPreview = computed(() => {
  if (!paymentPrincipalMode.value || (pendingPayment.value && !pendingPayment.value.payload.policy)) return null
  const amount = Math.round(Number(paymentAmount.value) * 100)
  let principal = Math.round(Number(paymentPrincipal.value) * 100)
  let interest = Math.round(Number(paymentInterest.value) * 100)
  if (principal === 0 && interest === 0) principal = amount
  else if (principal === 0) principal = amount - interest
  else if (interest === 0) interest = amount - principal
  if (![amount, principal, interest].every(Number.isFinite) || amount <= 0 || principal < 0 || interest < 0 || principal + interest !== amount) return null
  return ((paymentPrincipalMode.value === 'on_payment' ? principal : 0)
    + (paymentInterestMode.value === 'new_expense' ? interest : 0)) / 100
})
const pendingRevision = ref(0)
const pendingPayments = computed(() => {
  void pendingRevision.value
  return reminders.value.filter(reminder => {
    try { return !!readPendingRepayment('reminder', reminder.id) } catch { return false }
  })
})

const showDeleteModal = ref(false)
const deletingId = ref<string | null>(null)
const deleting = ref(false)

const activeLoans = computed(() => reminders.value.filter(r => r.is_enabled && !r.paid_off_at))
const paidOffLoans = computed(() => reminders.value.filter(r => r.paid_off_at))
const inactiveLoans = computed(() => reminders.value.filter(r => !r.is_enabled && !r.paid_off_at))
const debtAccounts = computed(() => accounts.value.filter(a => isDebtAccount(a.type) &&
  (a.debt_tracking_mode !== 'managed' || a.id === editingReminder.value?.account_id)))
const sourceAccounts = computed(() => accounts.value.filter(a => !isDebtAccount(a.type)))

watch(() => props.active, active => {
  if (active !== false) return
  calendar.value = null
  if (!saving.value) closeDialog()
  if (!paying.value) closePaymentDialog()
  if (!deleting.value) showDeleteModal.value = false
})

function clearPaymentValidation(event: Event) {
  paymentValidation.clearError(event)
  if (!pendingPayment.value && !paying.value) paymentError.value = ''
}

onBeforeUnmount(() => {
  calendar.value = null
  formSubmission.reset()
  paymentSubmission.reset()
})

async function loadData() {
  const result = await reads.refresh()
  if (result.error) toast.error('加载数据失败')
}

function goBack() {
  router.back()
}

function getLoanTypeInfo(type: LoanType) {
  return loanTypes.find(t => t.value === type) || loanTypes[4]
}

function reminderTone(loan: Reminder) {
  // Display identity is stable across list order and themes; never saved back.
  let hash = 2166136261
  for (const unit of `reminder:${loan.id}`.split('')) hash = Math.imul(hash ^ unit.charCodeAt(0), 16777619)
  return { '--reminder-raw': loan.color || 'var(--ledger-text-secondary)', '--reminder-series': `var(--ledger-series-${(hash >>> 0) % 6 + 1})` }
}

function showAllReminders() {
  const query = { ...route.query }
  delete query.account_id
  void router.replace({ query })
}

function getDaysUntilPayment(day: number): number {
  const today = new Date()
  const currentDay = today.getDate()
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()
  const paymentDay = Math.min(day, daysInMonth)
  if (paymentDay >= currentDay) return paymentDay - currentDay
  const daysInNextMonth = new Date(today.getFullYear(), today.getMonth() + 2, 0).getDate()
  return daysInMonth - currentDay + Math.min(day, daysInNextMonth)
}

function openCreate(event?: Event) {
  captureDialogTrigger(event)
  saveError.value = ''
  attachmentsUploading.value = false
  formSubmission.reset()
  editingReminder.value = null
  originalEvidence.value = ''
  editorValidation.reset()
  automaticAccountValues = {}
  editedAccountFields.clear()
  form.value = defaultForm()
  showDialog.value = true
}

function openEdit(reminder: Reminder, event?: Event) {
  captureDialogTrigger(event)
  saveError.value = ''
  attachmentsUploading.value = false
  formSubmission.reset()
  editingReminder.value = reminder
  originalEvidence.value = reminder.evidence || ''
  editorValidation.reset()
  automaticAccountValues = {}
  editedAccountFields.clear()
  accountFields.forEach(field => editedAccountFields.add(field))
  form.value = {
    name: reminder.name,
    account_id: reminder.account_id,
    loan_type: reminder.loan_type,
    payment_day: reminder.payment_day,
    billing_day: reminder.billing_day,
    advance_days: reminder.advance_days,
    amount: reminder.amount,
    principal: reminder.principal,
    principal_spending_mode: reminder.principal_spending_mode,
    current_balance: reminder.current_balance,
    interest_rate: reminder.interest_rate,
    start_date: reminder.start_date?.split('T')[0],
    target_date: reminder.target_date?.split('T')[0],
    color: reminder.color || '#3B82F6',
    remark: reminder.remark,
    evidence: reminder.evidence || ''
  }
  showDialog.value = true
}

function closeDialog() {
  attachmentsUploading.value = false
  formSubmission.reset()
  showDialog.value = false
  editingReminder.value = null
  originalEvidence.value = ''
  editorValidation.reset()
}

function openPayment(reminder: Reminder, event?: Event) {
  captureDialogTrigger(event)
  paymentSubmission.reset()
  paymentError.value = ''
  paymentValidation.reset()
  payingReminder.value = reminder
  paymentAmount.value = reminder.amount || 0
  paymentPrincipal.value = 0
  paymentInterest.value = 0
  paymentAccountId.value = ''
  paymentPrincipalMode.value = reminder.principal_spending_mode || ''
  paymentInterestMode.value = 'new_expense'
  paymentInterestConfirmed.value = false
  pendingPayment.value = null
  try {
    const pending = readPendingRepayment<PaymentPayload>('reminder', reminder.id)
    if (pending) restorePendingPayment(pending)
  } catch (error: any) {
    paymentError.value = error.message
  }
  showPaymentDialog.value = true
}

function restorePendingPayment(pending: PendingRepayment<PaymentPayload>) {
  pendingPayment.value = pending
  paymentAmount.value = pending.payload.amount
  paymentPrincipal.value = pending.payload.principal
  paymentInterest.value = pending.payload.interest
  paymentAccountId.value = pending.payload.accountId
  paymentPrincipalMode.value = pending.payload.policy?.principal_spending_mode || ''
  paymentInterestMode.value = pending.payload.policy?.interest_spending_mode || 'new_expense'
  paymentInterestConfirmed.value = pending.payload.policy?.interest_spending_mode === 'already_recorded'
  paymentError.value = pendingRepaymentMessage
}

function closePaymentDialog() {
  paymentSubmission.reset()
  paymentError.value = ''
  showPaymentDialog.value = false
  payingReminder.value = null
  pendingPayment.value = null
  paymentValidation.reset()
}

function rejectPayment(field: string, message: string) {
  paymentError.value = message
  paymentValidation.validate({ [field]: message })
}

async function submitPayment() {
  if (paying.value || !payingReminder.value || paymentValidation.isComposing()) return
  const id = payingReminder.value.id
  let pending: PendingRepayment<PaymentPayload> | null
  try {
    pending = readPendingRepayment<PaymentPayload>('reminder', id) || pendingPayment.value
  } catch (error: any) {
    paymentError.value = error.message
    toast.error(paymentError.value)
    return
  }
  const confirmingPrevious = !!pending
  if (pending) {
    // A committed payment may already have reduced the balance to zero.
    restorePendingPayment(pending)
  } else {
    paymentError.value = ''
    if (!paymentAccountId.value) {
      rejectPayment('paymentAccountId', '请选择还款账户')
      return
    }
    if (!paymentPrincipalMode.value) {
      rejectPayment('paymentPrincipalMode', '请选择本金是否计入消费，不会根据关联账户推断')
      return
    }
    if (paymentInterestMode.value === 'already_recorded' && !paymentInterestConfirmed.value) {
      rejectPayment('paymentInterestConfirmed', '请确认这笔利息已计入支出')
      return
    }
    const amount = Math.round(paymentAmount.value * 100)
    let principal = Math.round(paymentPrincipal.value * 100)
    let interest = Math.round(paymentInterest.value * 100)
    if (![amount, principal, interest].every(Number.isFinite) || amount <= 0 || principal < 0 || interest < 0) {
      const field = !Number.isFinite(amount) || amount <= 0 ? 'paymentAmount'
        : !Number.isFinite(principal) || principal < 0 ? 'paymentPrincipal' : 'paymentInterest'
      rejectPayment(field, '还款金额必须大于 0，本金和利息不能为负数')
      return
    }
    if (!paymentValidation.validate({
      paymentAmount: moneyError(paymentAmount.value, '还款总额', false, true),
      paymentPrincipal: moneyError(paymentPrincipal.value, '本金', true),
      paymentInterest: moneyError(paymentInterest.value, '利息', true),
    })) return
    // Match the backend: an omitted split is all principal; one part infers the other.
    if (principal === 0 && interest === 0) principal = amount
    else if (principal === 0) principal = amount - interest
    else if (interest === 0) interest = amount - principal
    if (principal < 0 || interest < 0 || principal + interest !== amount) {
      rejectPayment('paymentPrincipal', '本金+利息必须等于还款金额')
      return
    }
    const remaining = payingReminder.value.current_balance
    if (remaining != null && principal > Math.round(remaining * 100)) {
      rejectPayment('paymentPrincipal', `还款本金不能超过待还本金 ¥${remaining.toFixed(2)}`)
      return
    }
    try {
      pending = createPendingRepayment('reminder', id, {
        amount: amount / 100, accountId: paymentAccountId.value, principal: principal / 100, interest: interest / 100,
        policy: {
          spending_policy_version: 1,
          principal_spending_mode: paymentPrincipalMode.value,
          interest_spending_mode: paymentInterestMode.value,
        },
      })
      pendingPayment.value = pending
      pendingRevision.value += 1
    } catch (error: any) {
      paymentError.value = error.message
      toast.error(paymentError.value)
      return
    }
  }
  try {
    pending = startPendingRepaymentAttempt('reminder', id, pending)
    pendingPayment.value = pending
  } catch (error: any) {
    paymentError.value = error.message
    toast.error(paymentError.value)
    return
  }
  const key = pending.key
  const submission = paymentSubmission.begin()
  if (!submission) return
  let confirmed = false
  try {
    await reminderCommands.repay(id, pending)
    confirmed = true
    if (!clearPendingRepayment('reminder', id, key, pending.attempt)) throw Error('还款确认记录已变化，请重新打开核对原结果。')
    pendingRevision.value += 1
    if (!submission.isCurrent()) return
    toast.success('还款记录成功，已同步到明细')
    closePaymentDialog()
    paymentAmount.value = 0
    paymentPrincipal.value = 0
    paymentInterest.value = 0
    paymentAccountId.value = ''
  } catch (e: any) {
    let rejected = !confirmingPrevious && isDefinitiveRepaymentRejection(e)
    if (rejected) {
      try {
        rejected = clearPendingRepayment('reminder', id, key, pending.attempt)
        pendingRevision.value += 1
      } catch { rejected = false }
    }
    if (submission.isCurrent()) {
      if (rejected) pendingPayment.value = null
      else restorePendingPayment(pending)
      paymentError.value = rejected || confirmed ? e.message || '记录失败' : pendingRepaymentMessage
      toast.error(paymentError.value)
    } else if (rejected && !paying.value && pendingPayment.value?.key === key) {
      // A reopened confirmation can become editable when its only request was rejected.
      pendingPayment.value = null
      paymentError.value = e.message || '记录失败'
    }
  } finally {
    submission.finish()
  }
}

function reminderPayload<EmptyValue extends null | undefined>(emptyValue: EmptyValue) {
  const optionalNumber = (value: number | '' | undefined) => value === '' ? emptyValue : value
  return {
    ...form.value,
    name: form.value.name.trim(),
    billing_day: optionalNumber(form.value.billing_day),
    principal: optionalNumber(form.value.principal),
    current_balance: optionalNumber(form.value.current_balance),
    amount: optionalNumber(form.value.amount),
  }
}

async function submitForm() {
  if (saving.value || attachmentsUploading.value) return
  saveError.value = ''
  if (!editorValidation.validate({
    name: !form.value.name.trim() ? '请输入提醒名称' : undefined,
    payment_day: integerError(form.value.payment_day, '还款日', 1, 31),
    billing_day: integerError(form.value.billing_day, '账单日', 1, 31, true),
    principal: moneyError(form.value.principal, '追踪起点本金', true),
    current_balance: moneyError(form.value.current_balance, '当前欠款', true),
    amount: moneyError(form.value.amount, '月供或最低还款', true),
    advance_days: integerError(form.value.advance_days, '提前提醒天数', 0, 365),
  })) return

  const submission = formSubmission.begin()
  if (!submission) return
  const editingId = editingReminder.value?.id
  const previousEvidence = originalEvidence.value
  try {
    if (editingId) {
      const payload = {
        ...reminderPayload(null),
        account_id: form.value.account_id ?? (editingReminder.value?.account_id ? null : undefined),
      }
      await reminderCommands.update(editingId, payload)
      if (!submission.isCurrent()) return
      const failedCleanupPaths = await deleteRemovedAttachments(previousEvidence, payload.evidence)
      if (!submission.isCurrent()) return
      toast.success(
        failedCleanupPaths.length > 0
          ? `更新成功，但有 ${failedCleanupPaths.length} 个旧附件清理失败`
          : '更新成功'
      )
    } else {
      await reminderCommands.create(reminderPayload(undefined))
      if (!submission.isCurrent()) return
      toast.success('创建成功')
    }
    closeDialog()
  } catch (e: any) {
    if (submission.isCurrent()) {
      saveError.value = e.message || '保存失败，请重试'
      toast.error(saveError.value)
    }
  } finally {
    submission.finish()
  }
}

async function toggleReminder(id: string) {
  if (toggling.value.has(id)) return
  toggling.value.add(id)
  toggleError.value = ''
  try {
    await reminderCommands.toggle(id)
  } catch (e: any) {
    toggleError.value = e.message || '提醒状态更新失败，请重试'
    toast.error(toggleError.value)
  } finally {
    toggling.value.delete(id)
  }
}

function confirmDelete(id: string, event?: Event) {
  captureDialogTrigger(event)
  deleteError.value = ''
  deletingId.value = id
  showDeleteModal.value = true
}

async function handleDelete() {
  if (!deletingId.value || deleting.value) return
  deleteError.value = ''
  deleting.value = true
  try {
    await reminderCommands.delete(deletingId.value)
    showDeleteModal.value = false
    deletingId.value = null
    toast.success('删除成功')
  } catch (e: any) {
    deleteError.value = e.message || '删除失败，请重试'
    toast.error(deleteError.value)
  } finally {
    deleting.value = false
  }
}

function formatMoney(val: number | null | undefined) {
  if (val == null) return '¥0.00'
  return '¥' + val.toLocaleString('zh-CN', { minimumFractionDigits: 2 })
}

function selectLoanType(type: LoanType) {
  form.value.loan_type = type
  form.value.color = loanTypes.find(t => t.value === type)?.color || '#3B82F6'
}

function selectAccount(accountId: string | undefined) {
  form.value.account_id = accountId
  const account = accounts.value.find(a => a.id === accountId)
  const defaults = defaultForm()
  const next: Partial<CreateReminderParams> = account ? {
    name: account.name,
    payment_day: account.payment_day ?? defaults.payment_day,
    billing_day: account.billing_day ?? undefined,
    current_balance: Number.isFinite(account.current_balance) ? Math.max(0, account.current_balance) : undefined,
    interest_rate: account.interest_rate ?? undefined,
    color: account.color || defaults.color,
  } : defaults
  for (const field of accountFields) {
    if (editedAccountFields.has(field)) continue
    const prior = field in automaticAccountValues ? automaticAccountValues[field] : defaults[field]
    if (form.value[field] !== prior) continue
    Object.assign(form.value, { [field]: next[field] })
    automaticAccountValues[field] = next[field]
  }
}
</script>

<template>
  <div class="reminder-page" :class="props.embedded ? '' : 'min-h-full bg-(--ledger-canvas) text-(--ledger-text) pb-8'">
    <!-- Header -->
    <div v-if="!props.embedded" class="bg-(--ledger-surface-overlay) pt-4 pb-4 px-4 md:px-8 sticky top-0 z-30 border-b border-(--ledger-line)">
      <div class="max-w-3xl mx-auto flex items-center justify-between">
        <div class="flex items-center gap-4">
          <button @click="goBack" aria-label="返回上一页" class="finance-icon-button -ml-2">
            <ChevronLeft :size="20" />
          </button>
          <div class="w-12 h-12 rounded-(--ledger-control-radius) bg-(--ledger-selection) text-(--ledger-selection-text) flex items-center justify-center">
            <Calendar :size="28" />
          </div>
          <div>
            <h1 ref="dialogFallback" tabindex="-1" class="text-xl font-bold text-(--ledger-text)">负债管理</h1>
            <div class="text-sm text-(--ledger-text-secondary) mt-0.5">{{ reminders.length }} 笔负债</div>
          </div>
        </div>
        <button
          class="finance-icon-button" aria-label="添加提醒" :disabled="!hasLoaded"
          @click="openCreate"
        >
          <Plus :size="20" />
        </button>
      </div>
    </div>

    <div ref="contentRegion" role="region" aria-label="还款提醒内容" tabindex="-1" class="reminder-content mx-auto space-y-6" :class="props.embedded ? '' : 'max-w-3xl px-4 md:px-8 py-6'">
      <div v-if="loadError" role="alert" class="finance-notice is-error p-4 text-sm">
        <p>{{ loadError }}</p>
        <p v-if="hasLoaded">保留上次加载的提醒，请重新加载以核对最新状态。</p>
        <button :class="uiRetryButton" :disabled="loading" :aria-busy="loading" @click="retryWithFocus($event, loadData, () => contentRegion)">{{ loading ? '正在加载…' : '重新加载' }}</button>
      </div>
      <p v-if="toggleError" role="alert" class="finance-notice is-error p-4 text-sm">{{ toggleError }}</p>
      <div v-if="props.embedded" :class="uiWrappingRow">
        <div>
          <h2 ref="dialogFallback" tabindex="-1" class="text-base font-bold text-(--ledger-text)">还款提醒</h2>
          <p :class="uiCaptionBelow">{{ hasLoaded ? `${reminders.length} 笔提醒` : '尚未加载' }}</p>
        </div>
        <button class="finance-button is-primary gap-1.5 px-4 text-sm font-semibold" :disabled="!hasLoaded" @click="openCreate"><Plus :size="17" />添加提醒</button>
      </div>
      <div v-if="accountScope" :class="uiWrappingRow" role="status">
        <p :class="uiCaptionBelow">当前账户：{{ scopeName }} · {{ reminders.length }} 笔提醒</p>
        <button type="button" :class="buttonOutlineClass" @click="showAllReminders">查看全部提醒</button>
      </div>
      <p v-if="props.embedded" class="finance-notice p-4 text-xs leading-relaxed">
        提醒金额不与分期余额相加。管理多笔分期，请切换到“账户与分期”。
      </p>
      <div v-for="reminder in pendingPayments" :key="`pending-${reminder.id}`" role="alert" :class="warningClass">
        <p>{{ reminder.name }} 有一笔未确认还款，请先确认上次结果。</p>
        <button :class="uiRetryButton" @click="openPayment(reminder, $event)">确认上次还款结果</button>
      </div>
      <!-- Debt Summary Card -->
      <div v-if="debtSummary && (debtSummary.total_principal > 0 || activeLoans.length > 0)" :class="panelClass">
        <div class="flex items-center justify-between mb-4">
          <div class="flex items-center gap-2 text-(--ledger-text-secondary) text-sm">
            <Target :size="16" />
            <span>还款记录汇总</span>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div :class="uiSoftPanel">
            <div :class="uiQuietCaptionEnd">待还</div>
            <div class="text-base font-bold text-(--ledger-text) font-nums">{{ formatMoney(debtSummary.total_debt) }}</div>
          </div>
          <div :class="uiSoftPanel">
            <div :class="uiQuietCaptionEnd">累计记录还款</div>
            <div class="text-base font-bold text-(--ledger-success-text) font-nums">{{ formatMoney(debtSummary.total_paid) }}</div>
          </div>
          <div :class="uiSoftPanel">
            <div :class="uiQuietCaptionEnd">其中已记录利息</div>
            <div class="text-base font-bold text-(--ledger-link) font-nums">{{ formatMoney(recordedInterest) }}</div>
          </div>
        </div>
        <p :class="uiQuietHint">缺少可核实的追踪起点时，不推算已偿还比例；信用额度不代表本金。</p>
        <div v-if="paidOffLoans.length > 0" class="mt-4 pt-4 border-t border-(--ledger-line) flex items-center gap-2 text-(--ledger-success-text) text-sm">
          <CircleCheck :size="16" aria-hidden="true" />
          <span>已还清 {{ paidOffLoans.length }} 笔提醒</span>
        </div>
      </div>

      <!-- Active Loans -->
      <div v-if="activeLoans.length > 0">
        <h2 class="text-sm font-bold text-(--ledger-text-secondary) uppercase tracking-wider mb-3">进行中 ({{ activeLoans.length }})</h2>
        <div class="space-y-3">
          <div 
            v-for="loan in activeLoans" 
            :key="loan.id"
            class="finance-card reminder-card p-4 group"
          >
            <div :class="uiCardHeading">
              <div :class="uiRowGap3">
                <div class="reminder-icon w-10 h-10 shrink-0 rounded-xl flex items-center justify-center" :style="reminderTone(loan)">
                  <component :is="getLoanTypeInfo(loan.loan_type).icon" :size="20" aria-hidden="true" />
                </div>
                <div>
                  <div :class="uiStrongText">{{ loan.name || getLoanTypeInfo(loan.loan_type).label }}</div>
                  <div class="text-xs text-(--ledger-text-secondary) flex items-center gap-1.5">
                    <Calendar :size="12" />
                    <span>每月 {{ loan.payment_day }} 日</span>
                    <span v-if="getDaysUntilPayment(loan.payment_day) <= 7" class="text-(--ledger-warning-text) font-medium">
                      ({{ getDaysUntilPayment(loan.payment_day) === 0 ? '今天' : getDaysUntilPayment(loan.payment_day) + '天后' }})
                    </span>
                  </div>
                </div>
              </div>
              <div class="flex flex-wrap justify-end gap-0.5">
                <button v-if="calendarPreview(loan)" :aria-label="`导出日历 ${loan.name}`" title="导出日历" :class="uiMutedIconButton" :disabled="loading || !!loadError || toggling.has(loan.id)" @click="openCalendar(loan, $event)">
                  <CalendarArrowDown :size="14" aria-hidden="true" />
                </button>
                <button :aria-label="`编辑提醒 ${loan.name}`" :class="uiMutedIconButton" :disabled="toggling.has(loan.id)" @click="openEdit(loan, $event)">
                  <Edit2 :size="14" />
                </button>
                <button :aria-label="`暂停提醒 ${loan.name}`" class="finance-icon-button" :disabled="toggling.has(loan.id)" :aria-busy="toggling.has(loan.id)" @click="retryWithFocus($event, () => toggleReminder(loan.id), () => contentRegion)" title="暂停提醒">
                  <BellOff :size="14" />
                </button>
                <button :aria-label="`删除提醒 ${loan.name}`" :class="deleteIconClass" :disabled="toggling.has(loan.id)" @click="confirmDelete(loan.id, $event)">
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>

            <!-- Loan Details -->
            <div class="flex flex-wrap gap-2 text-xs">
              <div v-if="loan.principal" :class="uiSoftBadge">
                <span :class="uiQuietText">记录本金</span>
                <span class="font-medium ml-1">{{ formatMoney(loan.principal) }}</span>
              </div>
              <div v-if="loan.current_balance != null" :class="uiSoftBadge">
                <span :class="uiQuietText">待还</span>
                <span class="font-medium ml-1">{{ formatMoney(loan.current_balance) }}</span>
              </div>
              <div v-if="loan.amount" :class="uiSoftBadge">
                <span :class="uiQuietText">月供</span>
                <span class="font-medium ml-1">{{ formatMoney(loan.amount) }}</span>
              </div>
            </div>

            <!-- Record Payment Button -->
            <button 
              class="finance-button is-subtle mt-3 w-full text-sm font-medium"
              :disabled="toggling.has(loan.id)"
              @click="openPayment(loan, $event)"
            >
              + 记录还款
            </button>
          </div>
        </div>
      </div>

      <!-- Paid Off Loans -->
      <div v-if="paidOffLoans.length > 0">
        <h2 :class="uiUpperCaption">已还清</h2>
        <div class="space-y-2">
          <div 
            v-for="loan in paidOffLoans" 
            :key="loan.id"
            class="finance-card reminder-card p-4 group"
          >
            <div class="flex justify-between items-center">
              <div :class="uiRowGap3">
                <div class="w-10 h-10 shrink-0 rounded-xl bg-(--ledger-success-surface) flex items-center justify-center text-(--ledger-success-text)">
                  <component :is="getLoanTypeInfo(loan.loan_type).icon" :size="18" />
                </div>
                <div>
                  <div class="font-medium text-(--ledger-text) text-sm">{{ loan.name || getLoanTypeInfo(loan.loan_type).label }}</div>
                  <div class="text-xs text-(--ledger-text-secondary)">已还清 {{ formatMoney(loan.total_paid) }}</div>
                </div>
              </div>
              <button :aria-label="`删除提醒 ${loan.name}`" :class="deleteIconClass" :disabled="toggling.has(loan.id)" @click="confirmDelete(loan.id, $event)">
                <Trash2 :size="14" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Inactive Loans -->
      <div v-if="inactiveLoans.length > 0">
        <h2 :class="uiUpperCaption">已暂停</h2>
        <div class="space-y-2">
          <div 
            v-for="loan in inactiveLoans" 
            :key="loan.id"
            class="finance-card reminder-card p-4 group"
          >
            <div class="flex justify-between items-center">
              <div :class="uiRowGap3">
                <div class="w-10 h-10 shrink-0 rounded-xl bg-(--ledger-surface-subtle) flex items-center justify-center text-(--ledger-text-secondary)">
                  <BellOff :size="18" />
                </div>
                <div>
                  <div class="font-medium text-(--ledger-text) text-sm">{{ loan.name || getLoanTypeInfo(loan.loan_type).label }}</div>
                  <div :class="uiQuietCaption">每月 {{ loan.payment_day }} 日</div>
                </div>
              </div>
              <div class="flex gap-0.5">
                <button :aria-label="`启用提醒 ${loan.name}`" class="finance-icon-button" :disabled="toggling.has(loan.id)" :aria-busy="toggling.has(loan.id)" @click="retryWithFocus($event, () => toggleReminder(loan.id), () => contentRegion)" title="启用提醒">
                  <Bell :size="14" />
                </button>
                <button :aria-label="`删除提醒 ${loan.name}`" :class="deleteIconClass" :disabled="toggling.has(loan.id)" @click="confirmDelete(loan.id, $event)">
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Empty State -->
      <div v-if="hasLoaded && !loading && !loadError && reminders.length === 0" class="finance-card p-8 text-center">
        <div :class="uiEmptySymbol">
          <CreditCard :size="28" aria-hidden="true" />
        </div>
        <p class="text-(--ledger-text-secondary) mb-2">暂无还款提醒</p>
        <p class="text-(--ledger-text-secondary) text-sm mb-6">添加提醒，跟踪还款进度，按时偿还</p>
        <button v-if="!props.embedded" :class="uiPrimaryButton" @click="openCreate">
          添加提醒
        </button>
      </div>

      <!-- Loading -->
      <p v-if="loading" role="status" class="text-center text-(--ledger-text-secondary)" :class="hasLoaded ? 'py-2 text-sm' : 'py-12'">{{ hasLoaded ? '正在更新提醒…' : '正在加载提醒…' }}</p>
    </div>

    <AppDialog v-if="calendar && props.active !== false" title="导出日历" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="calendar = null">
      <p :class="uiStrongText">到期提醒 · {{ calendar.preview.date }} 09:00</p>
      <p :class="uiQuietText">当地时间 {{ calendar.preview.alarm }} 09:00 提醒{{ !calendar.preview.days && calendar.loan.advance_days ? '（提前提醒时间已过）' : '' }}</p>
      <p :class="uiCaptionBelow">仅含本次日期和通用标题。下载后请自行导入系统日历，后续变更不会同步。</p>
      <template #footer>
        <button :class="buttonOutlineClass" @click="calendar = null">取消</button>
        <button :class="uiPrimaryButton" @click="saveCalendar">下载 .ics</button>
      </template>
    </AppDialog>

    <!-- Create/Edit Dialog -->
    <AppDialog v-if="showDialog && props.active !== false" :title="editingReminder ? '编辑提醒' : '添加提醒'" :busy="saving || attachmentsUploading" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(saving || attachmentsUploading) || (closeDialog())">
      <form id="reminder-editor-form" novalidate @submit.prevent="submitForm" @input="editorValidation.clearError" @change="editorValidation.clearError" @compositionstart="editorValidation.compositionStart" @compositionend="editorValidation.compositionEnd" @keydown.capture="editorValidation.guardEnter">
      <div v-if="Object.keys(editorValidation.errors.value).length" role="alert" :class="warningClass">
        <p v-for="(message, name) in editorValidation.errors.value" :id="editorValidation.errorId(name)" :key="name">{{ message }}</p>
      </div>
      <fieldset :disabled="saving || attachmentsUploading" :class="uiPlainFieldset"><div class="space-y-5">
            <!-- Loan Type -->
            <div>
              <label :class="captionClass">负债类型</label>
              <div class="grid grid-cols-3 sm:grid-cols-5 gap-2">
                <button
                  v-for="type in loanTypes"
                  :key="type.value"
                  type="button"
                  :aria-pressed="form.loan_type === type.value"
                  class="reminder-type flex flex-col items-center gap-1 p-3 rounded-(--ledger-control-radius) border-2 ledger-state-transition"
                  :class="form.loan_type === type.value ? 'border-(--ledger-focus-ring) bg-(--ledger-selection) text-(--ledger-selection-text)' : 'border-(--ledger-line) bg-(--ledger-surface-subtle) text-(--ledger-text-secondary) hover:bg-(--ledger-action-subtle)'"
                  @click="selectLoanType(type.value)"
                >
                  <component :is="type.icon" :size="20" aria-hidden="true" />
                  <span class="whitespace-nowrap text-xs">{{ type.label }}</span>
                </button>
              </div>
            </div>

            <!-- Link Account -->
            <div v-if="debtAccounts.length > 0">
              <label :class="captionClass">关联账户（可选）</label>
              <select
                :value="form.account_id || ''"
                aria-label="提醒关联账户"
                :class="inputSelectClass"
                @change="(e: any) => selectAccount(e.target.value || undefined)"
              >
                <option value="">不关联账户</option>
                <option v-for="acc in debtAccounts" :key="acc.id" :value="acc.id">
                  {{ acc.name }} ({{ formatMoney(Math.abs(acc.current_balance)) }})
                </option>
              </select>
              <p :class="uiQuietHint">选择后自动填充账户信息，还款时同步更新余额</p>
            </div>

            <!-- Name -->
            <div>
              <label :class="captionClass">提醒名称</label>
              <input name="name" aria-label="提醒名称" :style="uiControlBounds"
                v-bind="editorValidation.field('name')" @input="editedAccountFields.add('name')"
                v-model="form.name"
                type="text"
                placeholder="例如：房贷、花呗"
                :class="inputWashedClass"
              />
            </div>

            <!-- Payment Day -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label :class="captionClass">还款日</label>
                <input name="payment_day" aria-label="还款日" :style="uiControlBounds"
                  v-bind="editorValidation.field('payment_day')" @input="editedAccountFields.add('payment_day')"
                  v-model.number="form.payment_day"
                  type="number"
                  min="1"
                  max="31"
                  placeholder="1-31"
                  :class="inputSolidClass"
                />
              </div>
              <div>
                <label :class="captionClass">账单日（可选）</label>
                <input name="billing_day" aria-label="账单日" :style="uiControlBounds"
                  v-bind="editorValidation.field('billing_day')" @input="editedAccountFields.add('billing_day')"
                  v-model.number="form.billing_day"
                  type="number"
                  min="1"
                  max="31"
                  placeholder="信用卡账单日"
                  :class="inputSolidClass"
                />
              </div>
            </div>

            <!-- Principal & Current Balance -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label :class="captionClass">追踪起点本金（可选）</label>
                <div class="relative">
                  <span :class="uiBoldFieldPrefix">¥</span>
                  <input name="principal" aria-label="追踪起点本金" :style="uiControlBounds" v-bind="editorValidation.field('principal')"
                    v-model.number="form.principal"
                    type="number"
                    step="0.01"
                    placeholder="已核实的起点本金，不填信用额度"
                    :class="inputLeadingClass"
                  />
                </div>
              </div>
              <div>
                <label :class="captionClass">当前欠款</label>
                <div class="relative">
                  <span :class="uiBoldFieldPrefix">¥</span>
                  <input name="current_balance" aria-label="当前欠款" :style="uiControlBounds"
                    v-bind="editorValidation.field('current_balance')" @input="editedAccountFields.add('current_balance')"
                    v-model.number="form.current_balance"
                    type="number"
                    step="0.01"
                    placeholder="待还金额"
                    :class="inputLeadingClass"
                  />
                </div>
              </div>
            </div>
            <p :class="uiQuietHint">信用额度不是本金。已有本金仅供核对，不据此推算历史已还金额或百分比。</p>

            <!-- Monthly Payment -->
            <div>
              <label :class="captionClass">月供/最低还款</label>
              <div class="relative">
                <span :class="uiBoldFieldPrefix">¥</span>
                <input name="amount" aria-label="月供/最低还款" :style="uiControlBounds"
                  v-bind="editorValidation.field('amount')"
                  v-model.number="form.amount"
                  type="number"
                  step="0.01"
                  placeholder="每月还款金额"
                  :class="inputLeadingClass"
                />
              </div>
            </div>

            <!-- Advance Days -->
            <div>
              <label :class="captionClass">提前几天提醒</label>
              <input name="advance_days" aria-label="提前几天提醒" :style="uiControlBounds"
                v-bind="editorValidation.field('advance_days')"
                v-model.number="form.advance_days"
                type="number"
                min="0"
                max="365"
                :class="inputSolidClass"
              />
            </div>

            <!-- Remark -->
            <label class="block">
              <span :class="captionClass">新付款本金消费默认</span>
              <select :value="form.principal_spending_mode || ''" aria-label="新付款本金消费默认" :class="inputSelectClass" @change="form.principal_spending_mode = ($event.target as HTMLSelectElement).value as PrincipalSpendingMode | ''">
                <option value="">未确认，付款时选择</option>
                <option value="repayment">偿还本金，不计消费</option>
                <option value="on_payment">付款时确认本金消费</option>
              </select>
              <span :class="uiQuietHint">仅作为新付款默认；关联账户不会代替选择，也不更改历史记录。</span>
            </label>
            <div>
              <label :class="captionClass">备注（可选）</label>
              <input name="remark" aria-label="备注" :style="uiControlBounds"
                v-model="form.remark"
                type="text"
                placeholder="添加备注"
                :class="inputSolidClass"
              />
            </div>

            <!-- Evidence Attachments -->
            <div v-if="editingReminder">
              <label :class="captionClass">
                <Paperclip :size="14" class="inline mr-1" />合同/凭证
              </label>
              <FileUpload
                :key="editingReminder.id"
                :disabled="saving"
                @uploading-change="attachmentsUploading = $event"
                v-model="form.evidence"
                category="reminders"
                :ref-id="editingReminder.id"
                :max-files="5"
              />
            </div>
            <div v-else :class="uiItalicCaption">
              保存后可添加合同/凭证附件
            </div>


          </div>
      </fieldset>
      <p v-if="saveError" role="alert" class="finance-notice is-error mt-4 p-3 text-sm">{{ saveError }}</p>
      </form>
      <template #footer><button
              type="submit" form="reminder-editor-form"
              :class="uiPrimaryBusyButton"
              :disabled="saving || attachmentsUploading"
              :aria-busy="saving || attachmentsUploading"
            >
              {{ attachmentsUploading ? '附件上传中…' : saving ? '保存中…' : '保存' }}
            </button></template>
    </AppDialog>

    <!-- Record Payment Dialog -->
    <AppDialog v-if="showPaymentDialog && props.active !== false" title="记录还款" :busy="paying" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(paying) || (closePaymentDialog())">
      <form id="reminder-payment-form" novalidate @submit.prevent="submitPayment" @compositionstart="paymentValidation.compositionStart" @compositionend="paymentValidation.compositionEnd" @keydown.capture="paymentValidation.guardEnter">
      <fieldset :disabled="paying" :class="uiPlainFieldset" @input="clearPaymentValidation" @change="clearPaymentValidation"><p class="text-(--ledger-text-secondary) text-center text-sm mb-4">{{ payingReminder?.name }}</p>
          <div class="relative mb-4">
            <label :class="uiFieldHint">还款总额</label>
            <span class="absolute left-4 bottom-4 text-(--ledger-text-secondary) font-bold text-lg">¥</span>
            <input name="paymentAmount" aria-label="还款总额" :style="uiControlBounds"
              v-bind="paymentValidation.field('paymentAmount')"
              v-model.number="paymentAmount"
              :disabled="paying || !!pendingPayment"
              type="number"
              step="0.01"
              class="ledger-form-control w-full h-14 pl-10 pr-4 text-2xl font-bold text-center"
            />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            <div>
              <label :class="uiFieldHint">本金</label>
              <div class="relative">
                <span :class="uiSmallFieldPrefix">¥</span>
                <input name="paymentPrincipal" aria-label="本金" :style="uiControlBounds"
                  v-bind="paymentValidation.field('paymentPrincipal')"
                  v-model.number="paymentPrincipal"
                  :disabled="paying || !!pendingPayment"
                  type="number"
                  step="0.01"
                  placeholder="可选"
                  :class="uiMoneyLeadingInput"
                />
              </div>
            </div>
            <div>
              <label :class="uiFieldHint">利息</label>
              <div class="relative">
                <span :class="uiSmallFieldPrefix">¥</span>
                <input name="paymentInterest" aria-label="利息" :style="uiControlBounds"
                  v-bind="paymentValidation.field('paymentInterest')"
                  v-model.number="paymentInterest"
                  :disabled="paying || !!pendingPayment"
                  type="number"
                  step="0.01"
                  placeholder="可选"
                  :class="uiMoneyLeadingInput"
                />
              </div>
            </div>
          </div>
          <div class="mb-4">
            <label :class="uiFieldHint">还款账户</label>
            <select name="paymentAccountId" aria-label="还款账户" :style="uiControlBounds"
              v-bind="paymentValidation.field('paymentAccountId')"
              v-model="paymentAccountId"
              :disabled="paying || !!pendingPayment"
              class="ledger-form-control w-full h-12 px-4"
            >
              <option value="">请选择账户</option>
              <option v-for="acc in sourceAccounts" :key="acc.id" :value="acc.id">
                {{ acc.name }}（¥{{ acc.current_balance.toFixed(2) }}）
              </option>
            </select>
            <p class="text-xs text-(--ledger-text-secondary) mt-2">选择账户后将自动扣减余额并记录到明细</p>
          </div>

          <div v-if="pendingPayment && !pendingPayment.payload.policy" class="mb-4 text-sm text-(--ledger-warning-text)" role="status">正在确认旧版未完成请求：保持原金额、账户和原消费口径，不转换为新付款。</div>
          <div v-else class="space-y-3 mb-4">
            <label class="block">
              <span :class="uiFieldHint">本次本金消费口径</span>
              <select v-model="paymentPrincipalMode" name="paymentPrincipalMode" v-bind="paymentValidation.field('paymentPrincipalMode')" aria-label="本次本金消费口径" :class="inputSelectClass" :disabled="paying || !!pendingPayment">
                <option value="">请选择，不根据关联账户推断</option>
                <option value="repayment">偿还本金，不计消费</option>
                <option value="on_payment">付款时确认本金消费</option>
              </select>
            </label>
            <label class="block">
              <span :class="uiFieldHint">本次利息消费口径</span>
              <select v-model="paymentInterestMode" aria-label="本次利息消费口径" :class="inputSelectClass" :disabled="paying || !!pendingPayment" @change="paymentInterestConfirmed = false">
                <option value="new_expense">新增利息支出（默认）</option>
                <option value="already_recorded">这笔利息已记支出，本次不重复计入</option>
              </select>
            </label>
            <label v-if="paymentInterestMode === 'already_recorded'" class="flex items-start gap-2 text-sm">
              <input v-model="paymentInterestConfirmed" name="paymentInterestConfirmed" v-bind="paymentValidation.field('paymentInterestConfirmed')" type="checkbox" :disabled="paying || !!pendingPayment" class="mt-1" />
              <span>我确认这笔利息已计入支出</span>
            </label>
            <p v-if="paymentSpendingPreview !== null" :class="[uiStrongText, 'text-sm tabular-nums']">实际付款 {{ formatMoney(paymentAmount) }} · 计入消费 {{ formatMoney(paymentSpendingPreview) }}</p>
          </div>
          <div v-if="Object.keys(paymentValidation.errors.value).length" role="alert" class="mt-3 text-sm text-(--ledger-warning-text)"><p v-for="(message, name) in paymentValidation.errors.value" :id="paymentValidation.errorId(name)" :key="name">{{ message }}</p></div>
          <p v-else-if="paymentError" role="alert" class="mt-3 text-sm text-(--ledger-warning-text)">{{ paymentError }}</p>
      </fieldset>
      </form>
      <template #footer><button
              :class="[buttonOutlineClass, 'reminder-payment-action']"
              @click="closePaymentDialog"
             :disabled="paying">
              取消
            </button>
            <button
              type="submit" form="reminder-payment-form"
              class="finance-button is-primary reminder-payment-action font-medium"
              :disabled="paying"
              :aria-busy="paying"
            >
              {{ paying ? '确认中…' : pendingPayment ? '确认上次还款结果' : '确认还款' }}
            </button></template>
    </AppDialog>

    <!-- Delete Confirm Modal -->
    <AppDialog v-if="showDeleteModal && props.active !== false" title="确认删除" :busy="deleting" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(deleting) || (showDeleteModal = false)">
      <fieldset :disabled="deleting" :class="uiPlainFieldset"><p class="text-(--ledger-text-secondary) text-center text-sm mb-6">删除后相关还款记录将从提醒中移除，已生成的账本交易会保留。</p>
      </fieldset>
      <p v-if="deleteError" role="alert" class="finance-notice is-error mb-4 p-3 text-sm">{{ deleteError }}</p>
      <template #footer><button
              :class="buttonOutlineClass"
              @click="showDeleteModal = false"
             :disabled="deleting">
              取消
            </button>
            <button :aria-busy="deleting"
              :class="buttonDangerClass"
              @click="handleDelete"
             :disabled="deleting">
              {{ deleting ? '删除中…' : '确认删除' }}
            </button></template>
    </AppDialog>
  </div>
</template>

<style scoped>
.reminder-content:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 4px; border-radius: var(--ledger-card-radius); }
.reminder-card { min-width: 0; overflow-wrap: anywhere; }
.reminder-content :deep(.font-nums) { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.reminder-card > div:first-child { flex-wrap: wrap; gap: 12px; }
.reminder-card > div:first-child > div:first-child { min-width: 0; flex: 1 1 12rem; }
.reminder-card > div:first-child > div:first-child > div:last-child { min-width: 0; }
.reminder-icon { --reminder-display: var(--reminder-raw); color: var(--reminder-display); background: color-mix(in srgb, var(--reminder-display) 9%, var(--ledger-surface)); }
:global(:root[data-ledger-theme]:not([data-ledger-theme="classic"]) .reminder-icon) { --reminder-display: var(--reminder-series); color: var(--ledger-text); }
.reminder-type:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; }
.reminder-type:disabled { color: var(--ledger-text-disabled); background: var(--ledger-surface-subtle); border-color: var(--ledger-line); cursor: not-allowed; }
.reminder-payment-action { flex: 1 1 0; }
@media (max-width: 480px) {
  .reminder-card > div:first-child > div:first-child { flex-basis: 100%; }
  .reminder-card > div:first-child > :last-child { margin-left: auto; }
}
</style>
