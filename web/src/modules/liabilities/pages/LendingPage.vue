<script setup lang="ts">
import {
  uiControlBounds,
  uiRetryButton,
  uiMetricValue,
  uiQuietHint,
  uiSubtleHint,
  uiTwoColumnGrid,
  uiQuietText,
  uiStrongText,
  uiQuietCaptionAbove,
  uiProgressFill,
  uiPlainFieldset,
  uiSmallHint,
  uiSettingRow,
  uiMediumBody,
  uiMutedCaption,
  uiSwitchLabel,
  uiItalicCaption,
  uiBoldFieldPrefix,
  uiMutedBody,
  uiWarningText,
  uiPrimaryBusyButton
} from '@/design-system/uiClasses'
import { buttonOutlineClass, warningClass, panelClass, inputWashedClass, buttonDangerClass, captionClass, inputTextClass, switchTrackClass, fieldSuffixClass, inputSelectClass } from '@/design-system/formStyles'
import AppDialog from '@/design-system/components/AppDialog.vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import { retryWithFocus } from '@/design-system/retryFocus'
import { ref, onMounted, onBeforeUnmount, computed, watch } from 'vue'
import { Plus, Trash2, Edit2, User, ArrowDownLeft, ArrowUpRight, Check, ChevronDown, Paperclip } from '@lucide/vue'
import { deleteRemovedAttachments, FileUpload } from '@/modules/transactions'
import { useLendingReads } from '../queries'
import { lendingCommands } from '../commands'
import { useLendingCreationWrite } from '../lendingCreation'
import type { Lending, CreateLendingParams, RecordRepaymentParams } from '../lendingApi'
import { toast } from '@/composables/useToast'
import { createFormSubmission } from '@/utils/formSubmission'
import { toLedgerInstant } from '@/utils/ledgerDate'
import LendingRecordsDialog from '../components/LendingRecordsDialog.vue'
import { dateError, moneyError, useLiabilityForm } from '../useLiabilityForm'
import { clearPendingRepayment, createPendingRepayment, isDefinitiveRepaymentRejection, pendingRepaymentMessage, readPendingRepayment, startPendingRepaymentAttempt, type PendingRepayment } from '../pendingRepayment'
import dayjs from 'dayjs'
import { continuityName } from '@/design-system/continuity'

const dialogTrigger = ref<HTMLElement | null>(null)
const dialogFallback = ref<HTMLElement | null>(null)
const lendingContent = ref<HTMLElement | null>(null)
const pageRetry = ref<HTMLButtonElement | null>(null)
const editorContent = ref<HTMLElement | null>(null)
function captureDialogTrigger(event?: Event) {
  if (typeof document === 'undefined') return
  dialogTrigger.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : document.activeElement as HTMLElement | null
}


const reads = useLendingReads()
const lendings = computed(() => reads.data.value?.lendings ?? [])
const accounts = computed(() => reads.data.value?.accounts ?? [])
const summary = computed(() => reads.data.value?.summary ?? null)
const loading = reads.isFetching
const hasLoaded = reads.hasLoaded
const loadError = computed(() => reads.error.value?.message ?? '')
const activeTab = ref<'lend_out' | 'borrow_in' | 'settled'>('lend_out')
const lendingTabs = [
  { value: 'lend_out', label: '借出', icon: ArrowUpRight },
  { value: 'borrow_in', label: '借入', icon: ArrowDownLeft },
  { value: 'settled', label: '已结清', icon: Check },
]
function selectTab(value: string) {
  if (value === 'lend_out' || value === 'borrow_in' || value === 'settled') activeTab.value = value
}

const showDialog = ref(false)
const editingLending = ref<Lending | null>(null)
const originalEvidence = ref('')
const recordsLending = ref<Lending | null>(null)
const editorValidation = useLiabilityForm('lending-editor-form')
const repaymentValidation = useLiabilityForm('lending-repayment-form')
const editorRequestError = ref('')
const formSubmission = createFormSubmission()
const creationWrite = useLendingCreationWrite()
const { pending: pendingCreation, error: creationError, ready: creationReady, restoring: restoringCreation,
  locked: creationLocked, terminal: creationTerminal } = creationWrite
const saving = computed(() => formSubmission.saving.value || creationWrite.saving.value)
const attachmentsUploading = ref(false)
const form = ref<CreateLendingParams>({
  type: 'lend_out',
  contact_name: '',
  contact_phone: '',
  contact_remark: '',
  principal: 0,
  interest_rate: undefined,
  lend_date: dayjs().format('YYYY-MM-DDTHH:mm'),
  due_date: undefined,
  account_id: undefined,
  remark: '',
  evidence: '',
  create_transaction: true
})

const showRepayDialog = ref(false)
const repayingLending = ref<Lending | null>(null)
const repaymentSubmission = createFormSubmission()
const repaying = repaymentSubmission.saving
const repaymentAttachmentsUploading = ref(false)
const repaymentAttachmentRef = ref('')
const repaymentError = ref('')
type RepaymentPayload = Omit<RecordRepaymentParams, 'idempotency_key'>
const pendingRepayment = ref<PendingRepayment<RepaymentPayload> | null>(null)
const pendingRevision = ref(0)
const pendingRepayments = computed(() => {
  void pendingRevision.value
  return lendings.value.filter(lending => {
    try { return !!readPendingRepayment('lending', lending.id) } catch { return false }
  })
})
const repayForm = ref<RecordRepaymentParams>({
  amount: 0,
  record_date: dayjs().format('YYYY-MM-DDTHH:mm'),
  account_id: undefined,
  remark: '',
  evidence: '',
  create_transaction: true
})

const showDeleteModal = ref(false)
const deletingId = ref<string | null>(null)
const deleting = ref(false)
const deleteError = ref('')

const activeLendOut = computed(() => lendings.value.filter(l => l.type === 'lend_out' && !l.is_settled))
const activeBorrowIn = computed(() => lendings.value.filter(l => l.type === 'borrow_in' && !l.is_settled))
const settledLendings = computed(() => lendings.value.filter(l => l.is_settled))

const displayList = computed(() => {
  if (activeTab.value === 'lend_out') return activeLendOut.value
  if (activeTab.value === 'borrow_in') return activeBorrowIn.value
  return settledLendings.value
})

function pendingLendingForm(pending: Extract<NonNullable<typeof pendingCreation.value>, { kind: 'lending' }>): CreateLendingParams {
  return {
    ...pending.payload,
    lend_date: dayjs(pending.payload.lend_date).format('YYYY-MM-DDTHH:mm'),
    due_date: pending.payload.due_date ? dayjs(pending.payload.due_date).format('YYYY-MM-DDTHH:mm') : undefined,
  }
}

// When account is selected, default to sync balance
watch(() => form.value.account_id, (newVal) => {
  if (newVal && !editingLending.value && !pendingCreation.value && !restoringCreation.value) {
    form.value.create_transaction = true
  }
})

watch(() => repayForm.value.account_id, (newVal) => {
  if (!pendingRepayment.value) {
    repayForm.value.create_transaction = !!newVal
  }
})

onMounted(() => {
  void creationWrite.restore()
})

watch(pendingCreation, (pending) => {
  if (!showDialog.value || editingLending.value || pending?.kind !== 'lending') return
  form.value = pendingLendingForm(pending)
}, { flush: 'sync' })

onBeforeUnmount(() => {
  formSubmission.reset()
  repaymentSubmission.reset()
})

async function loadData() {
  const result = await reads.refresh()
  if (result.error) toast.error('加载数据失败')
}

function formatMoney(amount: number | undefined): string {
  if (amount === undefined || amount === null) return '¥0.00'
  return `¥${amount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
}

function getProgress(lending: Lending): number {
  if (!lending.principal || lending.principal === 0) return 0
  return Math.min(100, (lending.total_repaid / lending.principal) * 100)
}

function getDaysInfo(lending: Lending): { text: string; color: string } {
  if (lending.is_settled) return { text: lending.settled_at ? `已结清 ${dayjs(lending.settled_at).format('YYYY/MM/DD')}` : '已结清', color: 'text-(--ledger-success-text)' }
  if (!lending.due_date) return { text: '', color: '' }
  const due = dayjs(lending.due_date)
  const today = dayjs()
  if (!due.isValid()) return { text: '', color: '' }
  const diff = due.startOf('day').diff(today.startOf('day'), 'day')
  
  if (diff < 0) return { text: `逾期 ${Math.abs(diff)} 天`, color: 'text-(--ledger-error-text)' }
  if (diff === 0) return { text: due.isBefore(today) ? '今天已到期' : '今天到期', color: 'text-(--ledger-warning-text)' }
  if (diff <= 7) return { text: `${diff} 天后到期`, color: 'text-(--ledger-warning-text)' }
  return { text: `${diff} 天后到期`, color: 'text-(--ledger-text-secondary)' }
}

async function openCreate(type: 'lend_out' | 'borrow_in', event?: Event) {
  captureDialogTrigger(event)
  attachmentsUploading.value = false
  formSubmission.reset()
  editingLending.value = null
  originalEvidence.value = ''
  editorValidation.reset()
  editorRequestError.value = ''
  const existingPending = pendingCreation.value?.kind === 'lending' ? pendingCreation.value : null
  form.value = existingPending ? pendingLendingForm(existingPending) : {
    type,
    contact_name: '',
    contact_phone: '',
    contact_remark: '',
    principal: 0,
    interest_rate: undefined,
    lend_date: dayjs().format('YYYY-MM-DDTHH:mm'),
    due_date: undefined,
    account_id: undefined,
    remark: '',
    evidence: '',
    create_transaction: false
  }
  showDialog.value = true
  await creationWrite.restore()
}

function openEdit(lending: Lending, event?: Event) {
  creationWrite.close()
  captureDialogTrigger(event)
  attachmentsUploading.value = false
  formSubmission.reset()
  editingLending.value = lending
  originalEvidence.value = lending.evidence || ''
  editorValidation.reset()
  editorRequestError.value = ''
  form.value = {
    type: lending.type,
    contact_name: lending.contact_name,
    contact_phone: lending.contact_phone || '',
    contact_remark: lending.contact_remark || '',
    principal: lending.principal,
    interest_rate: lending.interest_rate,
    lend_date: dayjs(lending.lend_date).format('YYYY-MM-DDTHH:mm'),
    due_date: lending.due_date ? dayjs(lending.due_date).format('YYYY-MM-DDTHH:mm') : undefined,
    account_id: lending.account_id,
    remark: lending.remark || '',
    evidence: lending.evidence || '',
    create_transaction: false
  }
  showDialog.value = true
}

function closeDialog() {
  creationWrite.close()
  attachmentsUploading.value = false
  formSubmission.reset()
  showDialog.value = false
  editingLending.value = null
  originalEvidence.value = ''
  editorValidation.reset()
}

function openRecords(lending: Lending, event: Event) {
  captureDialogTrigger(event)
  recordsLending.value = lending
}

async function submitForm() {
  if (saving.value || attachmentsUploading.value || editorValidation.isComposing()) return
  if ((editingLending.value || !pendingCreation.value) && !editorValidation.validate({
    contact_name: !form.value.contact_name.trim() ? '请输入联系人姓名' : undefined,
    principal: editingLending.value ? undefined : moneyError(form.value.principal, '借贷本金', false, true),
    lend_date: editingLending.value ? undefined : dateError(form.value.lend_date, '借贷发生日期'),
    due_date: dateError(form.value.due_date, '还款截止日', true),
  })) return
  editorRequestError.value = ''
  if (!editingLending.value) {
    const result = await creationWrite.submit(() => {
      const payload = { ...form.value }
      if (!payload.contact_name.trim() || !Number.isFinite(payload.principal) || payload.principal <= 0) throw Error('请填写联系人和有效金额')
      return { kind: 'lending', payload: {
        ...payload,
        lend_date: toLedgerInstant(payload.lend_date),
        due_date: payload.due_date ? toLedgerInstant(payload.due_date) : undefined,
      } }
    }, pending => {
      if (pending.kind !== 'lending') throw Error('待确认操作类型不匹配')
      return lendingCommands.create(pending.payload)
    })
    if (result === 'success') {
      toast.success('创建成功')
      closeDialog()
    } else if (result === 'error') toast.error(creationError.value)
    return
  }
  if (!form.value.contact_name || form.value.principal <= 0) {
    toast.warning('请填写联系人和金额')
    return
  }

  const submission = formSubmission.begin()
  if (!submission) return
  const editingId = editingLending.value?.id
  const payload = { ...form.value }
  const previousEvidence = originalEvidence.value
  try {
    const dueDate = payload.due_date ? toLedgerInstant(payload.due_date) : null
    if (editingId) {
      await lendingCommands.update(editingId, {
        contact_name: payload.contact_name,
        contact_phone: payload.contact_phone,
        contact_remark: payload.contact_remark,
        interest_rate: payload.interest_rate,
        due_date: dueDate,
        remark: payload.remark,
        evidence: payload.evidence
      })
      if (!submission.isCurrent()) return
      const failedCleanupPaths = await deleteRemovedAttachments(previousEvidence, payload.evidence)
      if (!submission.isCurrent()) return
      toast.success(
        failedCleanupPaths.length > 0
          ? `更新成功，但有 ${failedCleanupPaths.length} 个旧附件清理失败`
          : '更新成功'
      )
    }
    closeDialog()
  } catch (e: any) {
    if (submission.isCurrent()) {
      editorRequestError.value = e.message || '操作失败，请重试'
      toast.error(editorRequestError.value)
    }
  } finally {
    submission.finish()
  }
}

function finishCreationConfirmation() {
  if (creationWrite.finishConfirmation()) closeDialog()
}

function openRepay(lending: Lending, event?: Event) {
  captureDialogTrigger(event)
  repaymentAttachmentsUploading.value = false
  repaymentAttachmentRef.value = `${lending.id}_repay_${Date.now()}`
  repaymentSubmission.reset()
  repaymentError.value = ''
  repaymentValidation.reset()
  pendingRepayment.value = null
  repayingLending.value = lending
  repayForm.value = {
    amount: lending.current_balance,
    record_date: dayjs().format('YYYY-MM-DDTHH:mm'),
    account_id: undefined,
    remark: '',
    evidence: '',
    create_transaction: false
  }
  try {
    const pending = readPendingRepayment<RepaymentPayload>('lending', lending.id)
    if (pending) restorePendingRepayment(pending)
  } catch (error: any) {
    repaymentError.value = error.message
  }
  showRepayDialog.value = true
}

function restorePendingRepayment(pending: PendingRepayment<RepaymentPayload>) {
  pendingRepayment.value = pending
  repayForm.value = {
    ...pending.payload,
    record_date: dayjs(pending.payload.record_date).format('YYYY-MM-DDTHH:mm'),
  }
  repaymentError.value = pendingRepaymentMessage
}

function closeRepayDialog() {
  repaymentAttachmentsUploading.value = false
  repaymentSubmission.reset()
  repaymentError.value = ''
  showRepayDialog.value = false
  repayingLending.value = null
  pendingRepayment.value = null
  repaymentValidation.reset()
}

async function submitRepay() {
  if (repaying.value || repaymentAttachmentsUploading.value || !repayingLending.value || repaymentValidation.isComposing()) return
  const id = repayingLending.value.id
  let pending: PendingRepayment<RepaymentPayload> | null
  try {
    pending = readPendingRepayment<RepaymentPayload>('lending', id) || pendingRepayment.value
  } catch (error: any) {
    repaymentError.value = error.message
    toast.error(repaymentError.value)
    return
  }
  const confirmingPrevious = !!pending
  if (pending) {
    restorePendingRepayment(pending)
  } else {
    if (!repaymentValidation.validate({
      amount: moneyError(repayForm.value.amount, '还款金额', false, true),
      record_date: dateError(repayForm.value.record_date, '还款日期'),
      account_id: repayForm.value.create_transaction && !repayForm.value.account_id ? '请选择用于同步余额的账户' : undefined,
    })) return
    if (!Number.isFinite(repayForm.value.amount) || repayForm.value.amount <= 0) {
      toast.warning('请填写还款金额')
      return
    }
    const payload: RepaymentPayload = {
      amount: repayForm.value.amount,
      record_date: repayForm.value.record_date,
      account_id: repayForm.value.account_id,
      remark: repayForm.value.remark,
      evidence: repayForm.value.evidence,
      create_transaction: repayForm.value.create_transaction,
    }
    try {
      pending = createPendingRepayment('lending', id, {
        ...payload,
        record_date: toLedgerInstant(payload.record_date),
      })
      pendingRepayment.value = pending
      pendingRevision.value += 1
    } catch (error: any) {
      repaymentError.value = error.message
      toast.error(repaymentError.value)
      return
    }
  }
  try {
    pending = startPendingRepaymentAttempt('lending', id, pending)
    pendingRepayment.value = pending
  } catch (error: any) {
    repaymentError.value = error.message
    toast.error(repaymentError.value)
    return
  }
  const key = pending.key
  const submission = repaymentSubmission.begin()
  if (!submission) return
  let confirmed = false
  try {
    await lendingCommands.repay(id, pending)
    confirmed = true
    if (!clearPendingRepayment('lending', id, key, pending.attempt)) throw Error('还款确认记录已变化，请重新打开核对原结果。')
    pendingRevision.value += 1
    if (!submission.isCurrent()) return
    toast.success('还款记录成功')
    closeRepayDialog()
  } catch (e: any) {
    let rejected = !confirmingPrevious && isDefinitiveRepaymentRejection(e)
    if (rejected) {
      try {
        rejected = clearPendingRepayment('lending', id, key, pending.attempt)
        pendingRevision.value += 1
      } catch { rejected = false }
    }
    if (submission.isCurrent()) {
      if (rejected) pendingRepayment.value = null
      else restorePendingRepayment(pending)
      repaymentError.value = rejected || confirmed ? e.message || '还款失败' : pendingRepaymentMessage
      toast.error(repaymentError.value)
    } else if (rejected && !repaying.value && pendingRepayment.value?.key === key) {
      pendingRepayment.value = null
      repaymentError.value = e.message || '还款失败'
    }
  } finally {
    submission.finish()
  }
}

function confirmDelete(id: string, event?: Event) {
  captureDialogTrigger(event)
  deleteError.value = ''
  deletingId.value = id
  showDeleteModal.value = true
}

async function deleteItem() {
  if (!deletingId.value || deleting.value) return
  deleting.value = true
  deleteError.value = ''
  try {
    await lendingCommands.delete(deletingId.value)
    toast.success('删除成功')
    showDeleteModal.value = false
  } catch (e: any) {
    deleteError.value = e.message || '删除失败，请重试'
    toast.error(deleteError.value)
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <FinancePage title="借贷" :context="`${lendings.length} 笔借款`" :icon="User" tone="purple" :continuity-name="continuityName('page', 'lending')">
    <section ref="lendingContent" tabindex="-1" aria-label="借贷记录" class="lending-content space-y-6">
      <div v-if="loadError" role="alert" :class="warningClass">
        <p>{{ loadError }}</p>
        <button ref="pageRetry" type="button" :class="uiRetryButton" :disabled="loading" :aria-busy="loading" @click="retryWithFocus($event, loadData, () => loadError ? pageRetry : lendingContent)">{{ loading ? '正在重新加载…' : '重新加载' }}</button>
      </div>
      <p v-if="loading" role="status" :class="captionClass">{{ hasLoaded ? '正在更新借贷记录…' : '正在加载借贷记录…' }}</p>
      <div v-for="lending in pendingRepayments" :key="`pending-${lending.id}`" role="alert" :class="warningClass">
        <p>{{ lending.contact_name }} 有一笔未确认还款，请先确认上次结果。</p>
        <button :class="uiRetryButton" @click="openRepay(lending, $event)">确认上次还款结果</button>
      </div>
      <!-- Summary Cards -->
      <div v-if="summary" class="grid gap-4 sm:grid-cols-2">
        <div :class="panelClass">
          <div class="flex items-center gap-2 text-(--ledger-income) mb-3">
            <ArrowUpRight :size="18" />
            <span class="text-sm font-medium">应收</span>
          </div>
          <div class="lending-money" :class="uiMetricValue">{{ formatMoney(summary.total_receivable) }}</div>
          <div :class="uiQuietHint">{{ summary.active_lend_out }} 笔进行中</div>
        </div>
        <div :class="panelClass">
          <div class="flex items-center gap-2 text-(--ledger-expense) mb-3">
            <ArrowDownLeft :size="18" />
            <span class="text-sm font-medium">应付</span>
          </div>
          <div class="lending-money" :class="uiMetricValue">{{ formatMoney(summary.total_payable) }}</div>
          <div :class="uiQuietHint">{{ summary.active_borrow_in }} 笔进行中</div>
        </div>
      </div>

      <!-- Net Balance -->
      <div v-if="summary" class="finance-card flex flex-wrap items-center justify-between gap-2 p-4">
        <span :class="uiSubtleHint">净借贷影响</span>
        <span class="lending-money font-bold font-nums" :class="summary.net_lending >= 0 ? 'text-(--ledger-income)' : 'text-(--ledger-expense)'">
          {{ summary.net_lending >= 0 ? '+' : '' }}{{ formatMoney(summary.net_lending) }}
        </span>
      </div>

      <!-- Quick Actions -->
      <div v-if="pendingCreation || creationError" :class="warningClass" role="status">
        <p>{{ pendingCreation ? '有一笔新建借贷待确认，请先恢复原操作。' : creationError }}</p>
        <button v-if="pendingCreation" :class="uiRetryButton" @click="openCreate('lend_out', $event)">继续确认新建借贷</button>
        <button v-else :class="uiRetryButton" :disabled="restoringCreation" :aria-busy="restoringCreation" @click="retryWithFocus($event, creationWrite.restore, () => dialogFallback)">重新读取确认记录</button>
      </div>
      <div :class="uiTwoColumnGrid">
        <button 
          ref="dialogFallback" @click="openCreate('lend_out', $event)"
          class="finance-button py-3.5 min-w-0"
        >
          <Plus :size="18" />
          <span>记一笔借出</span>
        </button>
        <button 
          @click="openCreate('borrow_in', $event)"
          class="finance-button py-3.5 min-w-0"
        >
          <Plus :size="18" />
          <span>记一笔借入</span>
        </button>
      </div>

      <SelectionControl :model-value="activeTab" :options="lendingTabs" label="借贷类型" solid @update:model-value="selectTab" />

      <!-- List -->
      <div class="space-y-3">
        <div v-if="!loading && !loadError && displayList.length === 0" class="py-16 text-center">
          <div class="w-16 h-16 bg-(--ledger-surface-subtle) rounded-full flex items-center justify-center mx-auto mb-4">
            <User :size="28" :class="uiQuietText" />
          </div>
          <p class="finance-muted">暂无{{ activeTab === 'lend_out' ? '借出' : activeTab === 'borrow_in' ? '借入' : '已结清' }}记录</p>
        </div>

        <div
          v-for="lending in displayList"
          :key="lending.id"
          class="finance-card lending-card p-5 group"
        >
          <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div class="flex min-w-0 items-center gap-3">
              <div 
                class="lending-avatar"
              >
                {{ lending.contact_name.charAt(0) }}
              </div>
              <div class="min-w-0 lending-wrap">
                <h3 :class="uiStrongText">{{ lending.contact_name }}</h3>
                <div class="flex flex-wrap items-center gap-2 text-xs text-(--ledger-text-secondary)">
                  <span>{{ dayjs(lending.lend_date).format('YYYY/MM/DD') }}</span>
                  <span v-if="getDaysInfo(lending).text" :class="getDaysInfo(lending).color">
                    {{ getDaysInfo(lending).text }}
                  </span>
                </div>
              </div>
            </div>
            <div class="lending-actions flex flex-wrap w-full sm:w-auto items-center justify-end gap-1">
              <button type="button" class="finance-button is-subtle" @click="openRecords(lending, $event)">还款记录</button>
              <button 
                v-if="!lending.is_settled"
                @click="openRepay(lending, $event)"
                class="finance-button is-primary"
              >
                还款
              </button>
              <button :aria-label="`编辑借款 ${lending.contact_name}`" @click="openEdit(lending, $event)" class="finance-icon-button">
                <Edit2 :size="14" :class="uiQuietText" />
              </button>
              <button :aria-label="`删除借款 ${lending.contact_name}`" @click="confirmDelete(lending.id, $event)" class="finance-icon-button is-danger">
                <Trash2 :size="14" />
              </button>
            </div>
          </div>

          <div class="lending-amounts mb-3">
            <div>
              <p :class="uiQuietCaptionAbove">{{ lending.type === 'lend_out' ? '借出' : '借入' }}</p>
              <p class="lending-money text-lg font-bold text-(--ledger-text) font-nums">{{ formatMoney(lending.principal) }}</p>
            </div>
            <div class="sm:text-right">
              <p :class="uiQuietCaptionAbove">剩余</p>
              <p class="lending-money text-lg font-bold font-nums" :class="lending.type === 'lend_out' ? 'text-(--ledger-income)' : 'text-(--ledger-expense)'">
                {{ formatMoney(lending.current_balance) }}
              </p>
            </div>
          </div>

          <div class="lending-progress relative h-1 rounded-full overflow-hidden" aria-hidden="true">
            <div 

              :class="uiProgressFill"
              :style="{ width: `${getProgress(lending)}%` }"
            ></div>
          </div>
          <div class="flex flex-wrap justify-between items-center gap-2 mt-2 text-xs text-(--ledger-text-secondary)">
            <span class="lending-money font-nums">已还 {{ formatMoney(lending.total_repaid) }}</span>
            <span>{{ getProgress(lending).toFixed(0) }}%</span>
          </div>

          <p v-if="lending.remark" class="lending-wrap text-xs text-(--ledger-text-secondary) mt-3 pt-3 border-t border-(--ledger-divider)">
            {{ lending.remark }}
          </p>
        </div>
      </div>
    </section>

    <!-- Create/Edit Dialog -->
    <AppDialog v-if="showDialog" :title="editingLending ? '编辑记录' : (form.type === 'lend_out' ? '记一笔借出' : '记一笔借入')" :busy="saving || attachmentsUploading" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(saving || attachmentsUploading) || (closeDialog())">
      <p v-if="!editingLending && creationError" :class="warningClass" role="status">{{ creationError }}</p>
      <form ref="editorContent" tabindex="-1" aria-label="借贷编辑" id="lending-editor-form" novalidate @submit.prevent="submitForm" @input="editorValidation.clearError" @change="editorValidation.clearError" @compositionstart="editorValidation.compositionStart" @compositionend="editorValidation.compositionEnd" @keydown.capture="editorValidation.guardEnter">
      <div v-if="Object.keys(editorValidation.errors.value).length" role="alert" :class="warningClass"><p v-for="(message, name) in editorValidation.errors.value" :id="editorValidation.errorId(name)" :key="name">{{ message }}</p></div>
      <p v-if="editorRequestError" role="alert" :class="warningClass">{{ editorRequestError }}</p>
      <fieldset :disabled="saving || attachmentsUploading || (!editingLending && creationLocked)" :class="uiPlainFieldset"><div class="space-y-5">
            <!-- Contact Name -->
            <div>
              <label :class="captionClass">
                {{ form.type === 'lend_out' ? '借款人姓名' : '债权人姓名' }}
              </label>
              <input name="contact_name" aria-label="联系人姓名" :style="uiControlBounds"
                v-bind="editorValidation.field('contact_name')"
                v-model="form.contact_name"
                type="text"
                placeholder="对方姓名"
                :class="inputWashedClass"
              />
            </div>

            <!-- Amount -->
            <div>
              <label :class="captionClass">金额</label>
              <div class="relative">
                <span class="absolute left-4 top-1/2 -translate-y-1/2 text-(--ledger-text-secondary) font-bold text-2xl">¥</span>
                <input name="principal" :style="uiControlBounds"
                  v-bind="editorValidation.field('principal')"
                  v-model.number="form.principal"
                  type="number"
                  :readonly="!!editingLending"
                  aria-label="借贷本金"
                  step="0.01"
                  placeholder="0.00"
                  class="ledger-form-control w-full h-16 pl-10 pr-4 font-bold text-3xl"
                />
              </div>
            </div>

            <!-- Dates -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label :class="captionClass">日期</label>
                <input name="lend_date" :style="uiControlBounds"
                  v-bind="editorValidation.field('lend_date')"
                  v-model="form.lend_date"
                  type="datetime-local"
                  :readonly="!!editingLending"
                  aria-label="借贷发生日期"
                  :class="inputTextClass"
                />
              </div>
              <div>
                <label :class="captionClass">还款截止日（可选）</label>
                <input name="due_date" aria-label="还款截止日" :style="uiControlBounds"
                  v-bind="editorValidation.field('due_date')"
                  v-model="form.due_date"
                  type="datetime-local"
                  :class="inputTextClass"
                />
              </div>
            </div>

            <p v-if="editingLending" :class="uiSmallHint">
              本金和发生日期为历史记录，编辑时不可修改
            </p>

            <!-- Account Binding (Optional) -->
            <div v-if="!editingLending">
              <label :class="captionClass">关联账户（可选）</label>
              <div class="relative">
                <select name="account_id" aria-label="关联账户" :style="uiControlBounds"
                  v-model="form.account_id"
                  :class="inputSelectClass"
                >
                  <option :value="undefined">不关联</option>
                  <option v-for="account in accounts" :key="account.id" :value="account.id">
                    {{ account.name }} (¥{{ account.current_balance.toFixed(2) }})
                  </option>
                </select>
                <ChevronDown :class="fieldSuffixClass" :size="20" />
              </div>
            </div>

            <!-- Create Transaction -->
            <div v-if="form.account_id && !editingLending" :class="uiSettingRow">
              <div>
                <p :class="uiMediumBody">同步更新余额</p>
                <p :class="uiMutedCaption">{{ form.type === 'lend_out' ? '从账户扣除金额' : '向账户增加金额' }}</p>
              </div>
              <label :class="uiSwitchLabel">
                <input name="create_transaction" aria-label="同步更新余额" :style="uiControlBounds" type="checkbox" v-model="form.create_transaction" class="sr-only peer" />
                <div :class="switchTrackClass"></div>
              </label>
            </div>

            <!-- Remark -->
            <div>
              <label :class="captionClass">备注（可选）</label>
              <input name="remark" aria-label="备注" :style="uiControlBounds"
                v-model="form.remark"
                type="text"
                placeholder="添加备注"
                :class="inputWashedClass"
              />
            </div>

            <!-- Evidence Attachments -->
            <div v-if="editingLending">
              <label :class="captionClass">
                <Paperclip :size="14" class="inline mr-1" />凭证附件
              </label>
              <FileUpload
                :key="editingLending.id"
                :disabled="saving"
                @uploading-change="attachmentsUploading = $event"
                v-model="form.evidence"
                category="lendings"
                :ref-id="editingLending.id"
                :max-files="5"
              />
            </div>
            <div v-else :class="uiItalicCaption">
              保存后可添加凭证附件
            </div>


          </div>
      </fieldset>
      </form>
      <template #footer>
        <button v-if="!editingLending && creationTerminal" :class="buttonOutlineClass" :disabled="saving" @click="finishCreationConfirmation">结束本次确认</button>
        <button v-show="!editingLending && !creationReady && !restoringCreation" :disabled="!!editingLending || creationReady || restoringCreation" :class="buttonOutlineClass" @click="retryWithFocus($event, creationWrite.restore, () => editorContent)">重新读取确认记录</button>
        <button
              type="submit" form="lending-editor-form"
              :class="uiPrimaryBusyButton"
              :aria-busy="saving || attachmentsUploading || restoringCreation"
              :disabled="saving || attachmentsUploading || (!editingLending && !creationReady)"
            >
              {{ attachmentsUploading ? '附件上传中…' : saving ? '保存中…' : editingLending ? '保存' : restoringCreation ? '正在恢复…' : pendingCreation ? '重试确认结果' : '确认' }}
            </button></template>
    </AppDialog>

    <!-- Repay Dialog -->
    <AppDialog v-if="showRepayDialog" title="记录还款" :busy="repaying || repaymentAttachmentsUploading" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(repaying || repaymentAttachmentsUploading) || (closeRepayDialog())">
      <form id="lending-repayment-form" novalidate @submit.prevent="submitRepay" @input="repaymentValidation.clearError" @change="repaymentValidation.clearError" @compositionstart="repaymentValidation.compositionStart" @compositionend="repaymentValidation.compositionEnd" @keydown.capture="repaymentValidation.guardEnter">
      <div v-if="Object.keys(repaymentValidation.errors.value).length" role="alert" :class="warningClass"><p v-for="(message, name) in repaymentValidation.errors.value" :id="repaymentValidation.errorId(name)" :key="name">{{ message }}</p></div>
      <fieldset :disabled="repaying || repaymentAttachmentsUploading" :class="uiPlainFieldset"><div v-if="repayingLending" class="space-y-5">
            <!-- Info -->
            <div class="lending-wrap p-4 bg-(--ledger-surface-subtle) rounded-(--ledger-control-radius)">
              <div class="flex items-center gap-3 mb-2">
                <div 
                  class="lending-avatar"
                >
                  {{ repayingLending.contact_name.charAt(0) }}
                </div>
                <div class="min-w-0">
                  <p class="font-bold text-(--ledger-text)">{{ repayingLending.contact_name }}</p>
                  <p :class="uiMutedCaption">剩余 {{ formatMoney(repayingLending.current_balance) }}</p>
                </div>
              </div>
            </div>

            <!-- Amount -->
            <div>
              <label :class="captionClass">还款金额 *</label>
              <div class="relative">
                <span :class="uiBoldFieldPrefix">¥</span>
                <input name="amount" aria-label="还款金额" :style="uiControlBounds"
                  v-bind="repaymentValidation.field('amount')"
                  v-model.number="repayForm.amount"
                  :disabled="repaying || !!pendingRepayment"
                  type="number"
                  step="0.01"
                  class="ledger-form-control w-full h-12 pl-8 pr-4 font-bold text-lg"
                />
              </div>
            </div>

            <!-- Date -->
            <div>
              <label :class="captionClass">日期</label>
              <input name="record_date" aria-label="还款日期" :style="uiControlBounds"
                v-bind="repaymentValidation.field('record_date')"
                v-model="repayForm.record_date"
                :disabled="repaying || !!pendingRepayment"
                type="datetime-local"
                :class="inputTextClass"
              />
            </div>

            <!-- Account -->
            <div>
              <label :class="captionClass">关联账户</label>
              <div class="relative">
                <select name="account_id" aria-label="关联账户" :style="uiControlBounds"
                  v-bind="repaymentValidation.field('account_id')"
                  v-model="repayForm.account_id"
                  :disabled="repaying || !!pendingRepayment"
                  :class="inputSelectClass"
                >
                  <option :value="undefined">不关联</option>
                  <option v-for="account in accounts" :key="account.id" :value="account.id">
                    {{ account.name }}
                  </option>
                </select>
                <ChevronDown :class="fieldSuffixClass" :size="20" />
              </div>
            </div>

            <!-- Create Transaction -->
            <div v-if="repayForm.account_id" :class="uiSettingRow">
              <div>
                <p :class="uiMediumBody">同步更新余额</p>
                <p :class="uiMutedCaption">{{ repayingLending.type === 'lend_out' ? '向账户增加金额' : '从账户扣除金额' }}</p>
              </div>
              <label :class="uiSwitchLabel">
                <input name="create_transaction" aria-label="同步更新余额" :style="uiControlBounds" type="checkbox" v-model="repayForm.create_transaction" :disabled="repaying || !!pendingRepayment" class="sr-only peer" />
                <div :class="switchTrackClass"></div>
              </label>
            </div>

            <!-- Repay Evidence -->
            <div v-if="repayingLending">
              <label :class="captionClass">
                <Paperclip :size="14" class="inline mr-1" />还款凭证
              </label>
              <FileUpload
                v-if="!repaying && !pendingRepayment"
                :key="repaymentAttachmentRef"
                @uploading-change="repaymentAttachmentsUploading = $event"
                v-model="repayForm.evidence"
                category="lendings"
                :ref-id="repaymentAttachmentRef"
                :max-files="3"
              />
              <p v-else :class="uiMutedBody">原还款凭证已锁定，确认结果后可开始新还款。</p>
            </div>


            <p v-if="repaymentError" role="alert" :class="uiWarningText">{{ repaymentError }}</p>
          </div>
      </fieldset>
      </form>
      <template #footer><button
              type="submit" form="lending-repayment-form"
              :class="uiPrimaryBusyButton"
              :disabled="repaying || repaymentAttachmentsUploading"
              :aria-busy="repaying || repaymentAttachmentsUploading"
            >
              {{ repaymentAttachmentsUploading ? '附件上传中…' : repaying ? '确认中…' : pendingRepayment ? '确认上次还款结果' : '确认还款' }}
            </button></template>
    </AppDialog>

    <!-- Delete Modal -->
    <AppDialog v-if="showDeleteModal" title="确认删除" :busy="deleting" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(deleting) || (showDeleteModal = false)">
      <p v-if="deleteError" role="alert" class="finance-notice is-error p-3 mb-4">{{ deleteError }}</p>
      <fieldset :disabled="deleting" :class="uiPlainFieldset"><p class="text-(--ledger-text-secondary) text-center text-sm mb-6">删除后借贷和还款记录无法恢复，已生成的账本交易会保留。</p>
      </fieldset>
      <template #footer><button
              :class="buttonOutlineClass"
              @click="showDeleteModal = false"
             :disabled="deleting">
              取消
            </button>
            <button
              :class="buttonDangerClass"
              @click="deleteItem"
             :disabled="deleting" :aria-busy="deleting">
              {{ deleting ? '删除中…' : '删除' }}
            </button></template>
    </AppDialog>
    <LendingRecordsDialog v-if="recordsLending" :lending="recordsLending" :accounts="accounts" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" @close="recordsLending = null" />
  </FinancePage>
</template>

<style scoped>
.lending-content, .lending-card { min-width: 0; }
.lending-content:focus-visible, #lending-editor-form:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 3px; }
.lending-wrap, .lending-money { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.lending-avatar { display: flex; flex: none; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 50%; background: var(--ledger-action-subtle); color: var(--ledger-text); font-weight: 500; }
.lending-amounts { display: grid; gap: 12px; }
.lending-amounts > div { min-width: 0; }
.lending-progress { background: var(--ledger-surface-subtle); }
.lending-progress > div { background: var(--ledger-link); }
.lending-actions .finance-button { padding-inline: 10px; }
@media (min-width: 640px) { .lending-amounts { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
</style>
