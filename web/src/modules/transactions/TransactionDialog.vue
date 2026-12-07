<script setup lang="ts">
import {
  uiMutedCaption,
  uiWrappingActions
} from '@/design-system/uiClasses'
import { selectLeadingClass, inputSolidClass, inputLeadingClass, captionClass, fieldSuffixClass, fieldPrefixClass, buttonSecondaryClass, buttonDangerClass } from '@/design-system/formStyles'
import { ref, computed, nextTick, onBeforeUnmount, watch } from 'vue'
import { ChevronDown, Calendar, FileText, CreditCard, Paperclip, Users, Tag as TagIcon } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import UForm from '@nuxt/ui/components/Form.vue'
import FileUpload from './FileUpload.vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import type { CreateTransactionParams, Transaction } from '@/modules/transactions/api'
import { authApi } from '@/modules/identity'
import { useAuthStore } from '@/stores/auth'
import { useQueryClient } from '@tanstack/vue-query'
import { useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { isTransactionWriteRejection, type PendingTransactionWrite } from './transactionWriteJournal'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { createDraftRepository, type DraftContent, type DraftFile } from '@/modules/transactions/drafts'
import { notifyDraftsChanged, useTransactionDraft } from '@/modules/transactions/useTransactionDraft'
import { restoreDraftAttachments } from '@/modules/transactions/draftAttachments'
import type { Category } from '@/modules/classification'
import { toast } from '@/composables/useToast'
import { deleteRemovedAttachments } from './attachmentCleanup'
import { getCategoryEmoji } from '@/modules/classification'
import { encodeTransactionTags, parseTransactionTags } from '@/utils/tagValues'
import { toLedgerInstant } from '@/utils/ledgerDate'
import { createRequestGeneration } from '@/utils/requestGeneration'
import { transactionQueries, requireTransactionOwner } from './queries'
import { useTransactionOptions } from './useTransactionOptions'
import { transactionCommands } from './commands'
import { transactionDraftSchema, transactionFormSchema } from './schema'
import type { TransactionDialogOptions } from './transactionDialogOptions'
import dayjs from 'dayjs'

const props = defineProps<{
  visible: boolean
  editId?: string | null
  continuityName?: string
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'success'): void
}>()

const loading = ref(false)
const loadingInitialData = ref(false)
const transactionLoadFailed = ref(false)
const amountInput = ref<HTMLInputElement | null>(null)
const transactionTrigger = ref<HTMLElement | null>(null)
const retryingOptions = ref(false)
const dialogRequests = createRequestGeneration()
const dialogGeneration = ref(0)
const editTargetId = ref<string | null>(null)
const editVersion = ref('')
const editConflict = ref('')
const pendingCreate = ref<PendingTransactionWrite | null>(null)
const confirmationIssue = ref('')
const attachmentsUploading = ref(false)
const discardOpen = ref(false)
const initialForm = ref('')
const auth = useAuthStore()
const identity = useQueryIdentity()
const queryClient = useQueryClient()
const optionSources = useTransactionOptions(() => !!props.editId, () => props.visible)
const categories = computed(() => optionSources.data.value.categories)
const accounts = computed(() => optionSources.data.value.accounts)
const familyMembers = computed(() => optionSources.data.value.familyMembers.filter(member => member.is_enabled))
const tags = computed(() => optionSources.data.value.tags)
const optionFailures = optionSources.failures
let ownerSession = auth.sessionGeneration
let ownerIdentity: QueryIdentity | null = null
const originalTransaction = ref<Pick<Transaction, 'transaction_date' | 'account_id' | 'to_account_id'> | null>(null)
const persistence = useTransactionDraft()
const { issue: draftIssue, saving: draftSaving, saved: draftSaved } = persistence
const draftRestored = ref(false)
const draftFiles = ref<DraftFile[]>([])
let draftSession: ReturnType<typeof persistence.attach> | null = null
let createJournal: ReturnType<typeof createDraftRepository>['journal'] | null = null

const form = ref({
  type: 'expense' as 'income' | 'expense' | 'transfer',
  amount: '',
  account_id: '',
  to_account_id: '',
  category_id: '',
  member_id: '',
  paid_by_member_id: '',
  tag_names: [] as string[],
  transaction_date: dayjs().format('YYYY-MM-DDTHH:mm'),
  remark: '',
  images: ''
})

const savedTransactionId = ref<string | null>(null)
const originalImages = ref('')
const originalCategory = ref<Transaction['category'] | null>(null)
const originalAccount = ref<Transaction['account'] | null>(null)
const originalToAccount = ref<Transaction['to_account'] | null>(null)
const formErrors = ref<{ name?: string; message: string }[]>([])
const editorSchema = computed(() => pendingCreate.value && !editTargetId.value ? transactionDraftSchema : transactionFormSchema)

async function onFormError(event: { errors: { name?: string; message: string }[] }) {
  formErrors.value = event.errors
  await nextTick()
  const first = event.errors[0]?.name
  const targets: Record<string, string> = {
    amount: 'transaction-amount', account_id: 'transaction-account', to_account_id: 'transaction-to-account',
    category_id: 'transaction-categories', transaction_date: 'transaction-date',
  }
  const target = first && document.getElementById(targets[first] || '')
  if (target) (target.querySelector<HTMLElement>('button') || target).focus()
}

const fieldError = (name: string) => formErrors.value.some(error => error.name === name)
const errorDescription = (name: string) => fieldError(name) ? `transaction-error-${name}` : undefined
const optionFailed = (source: keyof TransactionDialogOptions['failures']) => Object.prototype.hasOwnProperty.call(optionFailures.value, source)

const typeOptions = [
  { value: 'expense', label: '支出' },
  { value: 'income', label: '收入' },
  { value: 'transfer', label: '转账' }
]

const categoryGroups = computed(() => {
  if (form.value.type === 'transfer') return []
  const groups = new Map<string, Category[]>()
  for (const category of categories.value) {
    if (category.type !== form.value.type) continue
    const group = groups.get(category.name) || []
    group.push(category)
    groups.set(category.name, group)
  }
  return [...groups.values()]
})
// Group only the picker presentation; historical IDs and API results stay intact.
const filteredCategories = computed(() => categoryGroups.value.map(group =>
  group.find(category => category.id === form.value.category_id) || group[0]!
))
const duplicateCategoryGroups = computed(() => categoryGroups.value.filter(group => group.length > 1))
const retainedCategoryName = computed(() => {
  const id = form.value.category_id
  if (!editTargetId.value || !id || categories.value.some(category => category.id === id)) return ''
  return originalCategory.value?.id === id ? originalCategory.value.name : '原分类（名称不可用）'
})

const canAttemptSubmit = computed(() => {
  if (loadingInitialData.value || transactionLoadFailed.value || editConflict.value || draftIssue.value || !ownerIdentity) return false
  if (draftFiles.value.some(file => file.status !== 'uploaded')) return false
  if (editTargetId.value && !editVersion.value.trim()) return false
  if (pendingCreate.value && !editTargetId.value) return true
  return !optionFailed('accounts') && (form.value.type === 'transfer' || !optionFailed('categories')) && !retryingOptions.value
})
const isValid = computed(() => canAttemptSubmit.value
  && (pendingCreate.value && !editTargetId.value || transactionFormSchema.safeParse(form.value).success))

function accountChoices(destination = false) {
  const originalId = destination ? originalTransaction.value?.to_account_id : originalTransaction.value?.account_id
  const original = destination ? originalToAccount.value : originalAccount.value
  const choices = accounts.value.filter(account => !account.is_archived).map(account => ({ id: account.id, label: account.name }))
  if (!editTargetId.value || !originalId || choices.some(account => account.id === originalId)) return choices
  const archived = accounts.value.find(account => account.id === originalId)
  choices.push({
    id: originalId,
    label: `${archived?.name || original?.name || '原账户（名称不可用）'}（${archived?.is_archived ? '已归档' : '不可用'}）`,
  })
  return choices
}
const sourceAccounts = computed(() => accountChoices())
const destinationAccounts = computed(() => accountChoices(true))
const retainedAccount = computed(() => editTargetId.value && (
  form.value.account_id === originalTransaction.value?.account_id && !accounts.value.some(account => account.id === form.value.account_id && !account.is_archived)
  || form.value.type === 'transfer' && form.value.to_account_id === originalTransaction.value?.to_account_id
    && !accounts.value.some(account => account.id === form.value.to_account_id && !account.is_archived)
))

function isCurrentDialog(generation: number, editId: string | null) {
  return dialogRequests.isLatest(generation) && props.visible && (props.editId || null) === editId
    && ownerSession === auth.sessionGeneration
    && (!ownerIdentity || JSON.stringify(ownerIdentity) === JSON.stringify(identity.value))
}

watch(() => [props.visible, props.editId] as const, async ([visible, id]) => {
  const generation = dialogRequests.begin()
  dialogGeneration.value = generation
  const editId = id || null
  ownerIdentity = null
  editTargetId.value = editId
  discardOpen.value = false
  initialForm.value = ''
  formErrors.value = []
  persistence.detach()
  draftSession = null
  loading.value = false
  if (!visible) {
    loadingInitialData.value = false
    return
  }
  transactionTrigger.value = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null
  loadingInitialData.value = true
  ownerSession = auth.sessionGeneration
  draftRestored.value = false
  draftFiles.value = []
  transactionLoadFailed.value = false
  retryingOptions.value = false
  resetForm('')
  pendingCreate.value = null
  confirmationIssue.value = ''
  attachmentsUploading.value = false
  createJournal = null
  try {
    await loadData(generation, editId)
    if (!isCurrentDialog(generation, editId)) return
    const profile = await authApi.getProfile()
    if (!isCurrentDialog(generation, editId)) return
    if (requireTransactionOwner(identity.value).userId !== profile.id) throw Error('无法确认当前用户，请关闭后重试')
    ownerIdentity = { ...identity.value }
    const repository = createDraftRepository(profile.id)
    let saved = await repository.read(editId)
    if (!isCurrentDialog(generation, editId)) return
    if (editId) {
      const loaded = await loadTransaction(editId, generation)
      if (isCurrentDialog(generation, editId)) transactionLoadFailed.value = !loaded
      if (saved && isCurrentDialog(generation, editId)) {
        const latestVersion = loaded ? editVersion.value : ''
        form.value = { ...saved.form, tag_names: [...saved.form.tag_names] }
        initialForm.value = saved.initialForm
        originalImages.value = saved.originalImages
        originalCategory.value = saved.originalCategory
        editVersion.value = saved.editVersion
        savedTransactionId.value = editId
        editConflict.value = !loaded
          ? '已恢复草稿，但尚未确认最新交易状态。请保留草稿，稍后重新打开核对；没有提交任何修改。'
          : latestVersion !== saved.editVersion
            ? '这笔交易已有变化，已恢复原版本的草稿。没有覆盖最新交易，请核对后重新读取。'
            : saved.editConflict
        transactionLoadFailed.value = false
      }
    } else {
      createJournal = repository.journal
      const pending = await createJournal.read()
      if (!isCurrentDialog(generation, editId)) return
      pendingCreate.value = pending
      // An old unbound request must not borrow files from an independent
      // unsent draft. That draft remains in storage until confirmation ends.
      if (pending && saved?.revision !== pending.draftRevision) saved = null
      if (saved && !pendingCreate.value) {
        form.value = { ...saved.form, tag_names: [...saved.form.tag_names] }
        initialForm.value = saved.initialForm
      }
      if (pendingCreate.value) {
        const payload = pendingCreate.value.payload
        form.value = {
          type: payload.type, amount: String(payload.amount), account_id: payload.account_id,
          to_account_id: payload.to_account_id || '', category_id: payload.category_id || '',
          member_id: payload.member_id || '', paid_by_member_id: payload.paid_by_member_id || '',
          tag_names: parseTransactionTags(payload.tags), transaction_date: dayjs(payload.transaction_date).format('YYYY-MM-DDTHH:mm'),
          remark: payload.remark || '', images: '',
        }
      }
    }
    if (!isCurrentDialog(generation, editId)) return
    draftFiles.value = saved?.files || []
    draftRestored.value = !!saved || !!pendingCreate.value
    // If the browser closed between recording an upload and applying v-model,
    // its durable file record still retains the returned attachment path.
    const images = form.value.images ? JSON.parse(form.value.images) as string[] : []
    for (const file of draftFiles.value) if (file.status === 'uploaded' && file.path && !images.includes(file.path)) images.push(file.path)
    if (images.length) form.value.images = JSON.stringify(images)
    draftSession = persistence.attach(repository, editId, saved?.revision || null)
  } catch (error) {
    if (isCurrentDialog(generation, editId)) {
      transactionLoadFailed.value = true
      toast.error((error as Error).message || '无法确认当前记账状态，请关闭后重试')
    }
  } finally {
    if (isCurrentDialog(generation, editId)) {
      if (!initialForm.value) initialForm.value = JSON.stringify(form.value)
      loadingInitialData.value = false
    }
  }
  if (isCurrentDialog(generation, editId)) {
    await nextTick()
    if (isCurrentDialog(generation, editId)) amountInput.value?.focus()
  }
}, { immediate: true, flush: 'sync' })

watch(() => auth.sessionGeneration, () => {
  dialogRequests.begin()
  persistence.detach()
  draftSession = null
  draftFiles.value = []
  pendingCreate.value = null
  resetForm('')
  if (props.visible) emit('update:visible', false)
}, { flush: 'sync' })

function draftContent(): DraftContent {
  return {
    form: { ...form.value, amount: String(form.value.amount), tag_names: [...form.value.tag_names] }, initialForm: initialForm.value,
    editVersion: editVersion.value, originalImages: originalImages.value,
    originalCategory: originalCategory.value, editConflict: editConflict.value,
    files: draftFiles.value.map(file => ({ ...file })),
  }
}

watch(form, () => {
  formErrors.value = []
  if (loadingInitialData.value || !props.visible || !draftSession || pendingCreate.value || ownerSession !== auth.sessionGeneration) return
  if (JSON.stringify(form.value) === initialForm.value && !draftFiles.value.length && !draftSession.hasDraft()) return
  void draftSession.save(draftContent()).catch(() => { /* A visible draft-storage issue keeps the input intact. */ })
}, { deep: true, flush: 'sync' })

async function persistDraftFiles(files: DraftFile[]) {
  if (!draftSession || ownerSession !== auth.sessionGeneration) throw Error('尚未确认当前草稿，附件未上传')
  draftFiles.value = files
  const images: string[] = form.value.images ? JSON.parse(form.value.images) : []
  for (const file of files) if (file.status === 'uploaded' && file.path && !images.includes(file.path)) images.push(file.path)
  if (images.length) form.value.images = JSON.stringify(images)
  await draftSession.save(draftContent())
}

async function retryDraft() {
  if (!draftSession) return
  try { await draftSession.retry(draftContent()) }
  catch (error) { toast.error((error as Error).message) }
}

watch(() => form.value.type, () => {
  // Initial detail hydration may include a retired category. A user changing
  // transaction type must choose again, even when that category is no longer
  // present in the active options.
  if (loadingInitialData.value) return
  form.value.category_id = ''
  form.value.to_account_id = ''
}, { flush: 'sync' })

async function loadData(generation: number, editId: string | null, retry = false) {
  await optionSources.load(retry)
  if (!isCurrentDialog(generation, editId)) return

  if (!retry && !editId && !form.value.account_id) {
    form.value.account_id = accounts.value.find(account => !account.is_archived)?.id || ''
  }
}

async function retryOptions() {
  if (retryingOptions.value || loading.value) return
  const generation = dialogGeneration.value
  const editId = editTargetId.value
  retryingOptions.value = true
  try { await loadData(generation, editId, true) }
  catch (error) {
    if (isCurrentDialog(generation, editId)) toast.error((error as Error).message || '选项加载失败，请重试')
  } finally {
    if (isCurrentDialog(generation, editId)) retryingOptions.value = false
  }
}

async function loadTransaction(editId: string, generation: number) {
  try {
    const tx = await queryClient.fetchQuery({ ...transactionQueries.detail(requireTransactionOwner(identity.value), editId), staleTime: 0 })
    if (!isCurrentDialog(generation, editId)) return false
    if (typeof tx.edit_version !== 'string' || !tx.edit_version.trim()) {
      editConflict.value = '未取得交易编辑版本，暂不能保存。请重新读取；若仍失败，请确认前后端已更新。当前草稿不会自动提交。'
      return false
    }
    form.value = {
      type: tx.type,
      amount: tx.amount.toString(),
      account_id: tx.account_id,
      to_account_id: tx.to_account_id || '',
      category_id: tx.category_id || '',
      member_id: tx.member_id || '',
      paid_by_member_id: tx.paid_by_member_id || '',
      tag_names: parseTransactionTags(tx.tags),
      transaction_date: dayjs(tx.transaction_date).format('YYYY-MM-DDTHH:mm'),
      remark: tx.remark || '',
      images: tx.images || ''
    }
    originalImages.value = tx.images || ''
    originalTransaction.value = { transaction_date: tx.transaction_date, account_id: tx.account_id, to_account_id: tx.to_account_id }
    originalCategory.value = tx.category?.id === tx.category_id ? tx.category : null
    originalAccount.value = tx.account?.id === tx.account_id ? tx.account : null
    originalToAccount.value = tx.to_account?.id === tx.to_account_id ? tx.to_account : null
    savedTransactionId.value = tx.id
    editVersion.value = tx.edit_version
    return true
  } catch (e) {
    if (!isCurrentDialog(generation, editId)) return false
    console.error('Load transaction failed:', e)
    toast.error('交易详情加载失败，请关闭后重试')
    return false
  }
}

function resetForm(accountId = accounts.value[0]?.id || '') {
  form.value = {
    type: 'expense',
    amount: '',
    account_id: accountId,
    to_account_id: '',
    category_id: '',
    member_id: '',
    paid_by_member_id: '',
    tag_names: [],
    transaction_date: dayjs().format('YYYY-MM-DDTHH:mm'),
    remark: '',
    images: ''
  }
  originalImages.value = ''
  originalTransaction.value = null
  originalCategory.value = null
  originalAccount.value = null
  originalToAccount.value = null
  savedTransactionId.value = null
  editVersion.value = ''
  editConflict.value = ''
}

// Only this explicit discard action replaces a conflicted draft. Failed reads
// leave the draft, attachment references and original version untouched.
async function reloadConflictedTransaction() {
  const editId = editTargetId.value
  if (!editId || !editConflict.value || loading.value || loadingInitialData.value || attachmentsUploading.value) return
  const generation = dialogRequests.begin()
  dialogGeneration.value = generation
  loadingInitialData.value = true
  const session = draftSession
  try {
    const loaded = await loadTransaction(editId, generation)
    if (loaded && isCurrentDialog(generation, editId)) {
      editConflict.value = ''
      transactionLoadFailed.value = false
      initialForm.value = JSON.stringify(form.value)
      await session?.clear()
      if (!isCurrentDialog(generation, editId)) return
      draftFiles.value = []
      draftRestored.value = false
    }
  } catch (error) {
    if (isCurrentDialog(generation, editId)) toast.error((error as Error).message || '重新读取失败，草稿仍保留')
  } finally {
    if (isCurrentDialog(generation, editId)) loadingInitialData.value = false
  }
}

function close() {
  if (loading.value || attachmentsUploading.value) return
  // Uncertain writes already have a durable confirmation record; closing must
  // never discard or replace the original request.
  if (draftIssue.value || draftSaving.value || !pendingCreate.value && initialForm.value
    && (JSON.stringify(form.value) !== initialForm.value || draftFiles.value.length > 0)) {
    discardOpen.value = true
    return
  }
  finishClose()
}

function finishClose() {
  dialogRequests.begin()
  loadingInitialData.value = false
  emit('update:visible', false)
}

async function discardChanges() {
  if (loading.value || attachmentsUploading.value) return
  const generation = dialogGeneration.value
  const editId = editTargetId.value
  try {
    await draftSession?.discard()
    if (!isCurrentDialog(generation, editId)) return
    discardOpen.value = false
    await nextTick()
    if (isCurrentDialog(generation, editId)) finishClose()
  } catch (error) { toast.error((error as Error).message) }
}

async function keepDraftAndClose() {
  const generation = dialogGeneration.value
  const editId = editTargetId.value
  try {
    await draftSession?.flush()
    if (!isCurrentDialog(generation, editId)) return
    discardOpen.value = false
    await nextTick()
    if (isCurrentDialog(generation, editId)) finishClose()
  } catch (error) { toast.error((error as Error).message) }
}

onBeforeUnmount(() => {
  dialogRequests.begin()
})

async function submit() {
  if (!isValid.value || loading.value || attachmentsUploading.value || discardOpen.value) return
  
  const generation = dialogGeneration.value
  const editId = editTargetId.value
  if (!isCurrentDialog(generation, editId)) return
  const submittedForm = { ...form.value, tag_names: [...form.value.tag_names] }
  const submittedOriginalImages = originalImages.value
  const submittedEditVersion = editVersion.value
  const journal = createJournal
  const session = draftSession
  const submittedOwnerSession = ownerSession
  const submittedIdentity = { ...ownerIdentity! }
  const submittedPrevious = originalTransaction.value || {}
  let attempted: PendingTransactionWrite | null = null
  let editCommitted = false
  loading.value = true
  try {
    await session?.flush()
    if (!isCurrentDialog(generation, editId)) return
    if (editId && draftFiles.value.length) {
      const restored = await restoreDraftAttachments(editId, submittedForm.images, draftFiles.value,
        () => isCurrentDialog(generation, editId), sessionRequestOptions(submittedIdentity))
      if (!isCurrentDialog(generation, editId)) return
      form.value.images = restored.images
      submittedForm.images = restored.images
      await persistDraftFiles(restored.files)
      if (!isCurrentDialog(generation, editId)) return
    }
    // Convert datetime-local to ISO string
    const txDate = toLedgerInstant(submittedForm.transaction_date)
    
    const params: CreateTransactionParams = {
      type: submittedForm.type,
      amount: parseFloat(submittedForm.amount),
      account_id: submittedForm.account_id,
      transaction_date: txDate,
      remark: submittedForm.remark || undefined,
      images: submittedForm.images || undefined,
      tags: encodeTransactionTags(submittedForm.tag_names)
    }

    params.member_id = submittedForm.member_id || undefined
    params.paid_by_member_id = submittedForm.paid_by_member_id || undefined
    
    if (submittedForm.type === 'transfer') {
      params.to_account_id = submittedForm.to_account_id
    } else {
      params.category_id = submittedForm.category_id
    }
    
    if (editId) {
      await transactionCommands.update(submittedIdentity, editId, { ...params, expected_revision: submittedEditVersion }, submittedPrevious)
      editCommitted = true
      // A completed request can outlive its editor. Local cleanup remains
      // bound to the old owner; never send cleanup using a new user's session.
      if (submittedOwnerSession !== auth.sessionGeneration) return
      await session?.clear()
      if (submittedOwnerSession !== auth.sessionGeneration) return
      const failedCleanupPaths = await deleteRemovedAttachments(submittedOriginalImages, submittedForm.images,
        () => submittedOwnerSession === auth.sessionGeneration, sessionRequestOptions(submittedIdentity))
      if (isCurrentDialog(generation, editId)) toast.success(
        failedCleanupPaths.length > 0
          ? `修改成功，但有 ${failedCleanupPaths.length} 个旧附件清理失败`
          : '修改成功'
      )
    } else {
      if (!journal) throw Error('尚未确认当前用户，请关闭后重新打开')
      const stored = await journal.read()
      if (!isCurrentDialog(generation, editId)) return
      if (stored && !pendingCreate.value) throw Error('另一处正在确认记账。当前输入仍在，请先关闭后核对原请求，没有发送当前内容。')
      if (stored && pendingCreate.value && stored.key !== pendingCreate.value.key) throw Error('记账确认记录已变化，请关闭后重新打开')
      if (!session) throw Error('尚未确认当前草稿，请关闭后重新打开')
      const record = stored || pendingCreate.value || await session.stage(params)
      attempted = await journal.attempt(record)
      if (!isCurrentDialog(generation, editId)) return
      if (isCurrentDialog(generation, editId)) pendingCreate.value = attempted
      await transactionCommands.create(submittedIdentity, attempted.payload)
      if (!await journal.complete(attempted)) throw Error('另一轮结果确认仍在进行，请继续确认上次记账')
      notifyDraftsChanged()
      if (isCurrentDialog(generation, editId)) pendingCreate.value = null
      if (isCurrentDialog(generation, editId)) toast.success('记账成功')
    }
    
    if (isCurrentDialog(generation, editId)) {
      emit('success')
      finishClose()
    }
  } catch (e: any) {
    if (editCommitted) {
      if (isCurrentDialog(generation, editId)) {
        editConflict.value = '交易已保存，但本地草稿或附件清理尚未完成。请核对最新交易后重新读取，不要重复提交。'
        toast.error('交易已保存，请核对后重新读取')
      }
      return
    }
    if (e instanceof SessionUnavailableError) {
      if (isCurrentDialog(generation, editId)) toast.error(e.message)
      return
    }
    if (isCurrentDialog(generation, editId) && editId && ([409, 428].includes(e.status) || [40914, 42801].includes(e.code))) {
      editConflict.value = '这笔交易已变化或缺少编辑版本，本次未保存。你的草稿仍保留在表单中，请先复制需要保留的内容，再重新读取最新交易后编辑。'
      toast.error('交易未保存，草稿已保留，请重新读取最新交易')
      return
    }
    if (isCurrentDialog(generation, editId) && editId && e.status === 404) {
      editConflict.value = '这笔交易已删除或不可用，本次未保存。草稿仍保留在表单中，请先复制需要保留的内容，再关闭并核对交易明细。'
      toast.error('交易不可用，草稿已保留')
      return
    }
    if (isCurrentDialog(generation, editId) && attempted && [40903, 40913].includes(e.code)) {
      confirmationIssue.value = `${e.message || '原记账状态已变化'}。请先核对明细；结束确认不会新增或撤销交易。`
    }
    if (attempted?.attempt === 1 && isTransactionWriteRejection(e) && journal) {
      try {
        if (await journal.clear(attempted) && isCurrentDialog(generation, editId)) pendingCreate.value = null
      } catch (storageError) {
        if (isCurrentDialog(generation, editId)) toast.error((storageError as Error).message)
      }
    }
    if (isCurrentDialog(generation, editId)) toast.error(e.message || '保存失败')
  } finally {
    if (isCurrentDialog(generation, editId)) loading.value = false
  }
}

async function finishCreateConfirmation() {
  if (loading.value || !confirmationIssue.value || !pendingCreate.value || !draftSession) return
  const generation = dialogGeneration.value
  const editId = editTargetId.value
  const session = draftSession, pending = pendingCreate.value
  loading.value = true
  loadingInitialData.value = true
  try {
    const saved = await session.finishConfirmation(pending)
    if (!isCurrentDialog(generation, editId)) return
    pendingCreate.value = null
    confirmationIssue.value = ''
    resetForm()
    if (saved) {
      form.value = { ...saved.form, tag_names: [...saved.form.tag_names] }
      initialForm.value = saved.initialForm
      draftFiles.value = saved.files
    } else {
      initialForm.value = JSON.stringify(form.value)
      draftFiles.value = []
    }
    draftRestored.value = !!saved
    toast.success(saved ? '已结束确认，已恢复尚未提交的草稿' : '已结束本次确认，没有新增或撤销交易')
  } catch (error) {
    if (isCurrentDialog(generation, editId)) toast.error((error as Error).message)
  } finally {
    if (isCurrentDialog(generation, editId)) {
      loading.value = false
      loadingInitialData.value = false
    }
  }
}

function toggleTag(name: string) {
  const selected = form.value.tag_names
  form.value.tag_names = selected.includes(name)
    ? selected.filter((value) => value !== name)
    : [...selected, name]
}
</script>

<template>
  <AppDialog v-if="visible" :title="props.editId ? '编辑交易' : '新增交易'" close-label="关闭交易表单" :busy="loading || attachmentsUploading" :return-focus="transactionTrigger" :continuity-name="continuityName" sheet @close="close">
    <UForm id="transaction-form" :schema="editorSchema" :state="form" :transform="false" :loading-auto="false" novalidate
      :disabled="loadingInitialData || transactionLoadFailed || loading || attachmentsUploading"
      @submit="submit" @error="onFormError">
        <div v-if="formErrors.length" role="alert" class="mb-4 text-sm text-[var(--ledger-error-text)]">
          <p v-for="(error, index) in formErrors" :id="`transaction-error-${error.name || index}`" :key="`${error.name}-${index}`">{{ error.message }}</p>
        </div>
        <div class="flex justify-center mb-4">
          <SelectionControl :model-value="form.type" :options="typeOptions" label="交易类型"
            :disabled="loadingInitialData || transactionLoadFailed || loading || !!pendingCreate"
            @update:model-value="form.type = $event as typeof form.type" />

        </div>

        <!-- Form Content -->
        <div v-if="draftIssue" role="alert" class="finance-notice is-warning mb-4 p-3 text-sm">
          <p>{{ draftIssue }}。当前输入仍保留在表单中，请勿清除站点数据。</p>
          <button type="button" class="mt-1 min-h-11 underline" :disabled="loading || attachmentsUploading || draftSaving" @click="retryDraft">重试保存草稿</button>
        </div>
        <p v-else-if="draftRestored && !pendingCreate" role="status" class="mb-4 text-sm text-secondary">
          {{ editTargetId ? '已恢复此浏览器中的草稿，更改尚未保存到该笔交易。' : '已恢复此浏览器中的草稿，尚未记入账本。' }}
        </p>
        <p v-if="draftFiles.some(file => file.status !== 'uploaded')" role="status" class="mb-4 text-sm text-[var(--ledger-warning-text)]">
          附件尚未上传完成，可在下方重试或移除后保存。
        </p>
        <div v-if="editConflict" role="alert" class="finance-notice is-warning mb-4 p-4 text-sm">
          <p>{{ editConflict }}</p>
          <button :aria-busy="loadingInitialData" type="button" :disabled="loadingInitialData || loading || attachmentsUploading" class="mt-2 min-h-11 underline" @click="reloadConflictedTransaction">
            {{ loadingInitialData ? '正在重新读取…' : '放弃当前草稿，重新读取' }}
          </button>
        </div>
        <p v-if="pendingCreate" role="status" class="px-6 pb-2 text-sm text-[var(--ledger-warning-text)]">
          上次记账结果尚未确认，已保留原金额及账户。请先确认上次结果。
        </p>
        <div v-if="confirmationIssue" role="alert" class="px-6 pb-3 text-sm text-[var(--ledger-warning-text)]">
          <p>{{ confirmationIssue }}</p>
          <div class="mt-2 flex flex-wrap gap-3">
            <a href="#/transactions" class="inline-flex min-h-11 items-center text-primary underline" :aria-disabled="loading || attachmentsUploading" @click="loading || attachmentsUploading ? $event.preventDefault() : close()">查看明细</a>
            <button type="button" :disabled="loading" class="min-h-11 underline" @click="finishCreateConfirmation">核对后结束确认</button>
          </div>
        </div>
        <!-- Keep native fieldset layout separate from the scroll container. -->
        <div class="min-w-0">
        <fieldset :disabled="loadingInitialData || transactionLoadFailed || loading || !!pendingCreate" class="min-w-0 border-0 p-0 m-0 space-y-5">
          <!-- Amount Input -->
          <div>
            <label for="transaction-amount" :class="captionClass">金额</label>
            <div class="transaction-amount-field">
              <span class="transaction-currency">¥</span>
              <input
                ref="amountInput"
                id="transaction-amount"
                name="amount"
                v-model="form.amount"
                type="number"
                step="0.01"
                placeholder="0.00"
                :aria-invalid="fieldError('amount') || undefined"
                :aria-describedby="errorDescription('amount')"
                class="ledger-form-control transaction-amount w-full h-16 pl-10 pr-4 text-3xl font-semibold font-nums"
              />
            </div>
          </div>
          
          <!-- Category Grid -->
          <div v-if="form.type !== 'transfer'">
            <label :class="captionClass">选择分类</label>
            <p v-if="optionFailed('categories')" role="alert" class="mb-3 text-sm text-[var(--ledger-warning-text)]">
              分类加载失败，尚不能确认可用分类；恢复后可保存当前输入。
              <button type="button" class="min-h-11 underline" :disabled="retryingOptions || loading" @click="retryOptions">重试分类</button>
            </p>
            <p v-else-if="!loadingInitialData && !filteredCategories.length" role="status" class="mb-3 text-sm text-secondary">暂无{{ form.type === 'income' ? '收入' : '支出' }}分类，请先添加分类。</p>
            <div v-if="retainedCategoryName" aria-label="当前保留分类" class="mb-3 rounded-xl bg-primary/10 px-3 py-2 text-sm">
              <p class="font-medium">当前分类：{{ retainedCategoryName }}（已停用或不可用）</p>
              <p class="mt-1 text-secondary">本次继续保留原分类；只有主动选择其他分类才会更换。</p>
            </div>
            <div id="transaction-categories" role="group" aria-label="选择分类" tabindex="-1"
              :aria-invalid="fieldError('category_id') || undefined" :aria-describedby="errorDescription('category_id')" class="grid grid-cols-5 gap-2">
              <button
                v-for="cat in filteredCategories"
                :key="cat.id"
                type="button"
                :aria-label="`选择${cat.name}分类`"
                :aria-pressed="form.category_id === cat.id"
                class="transaction-category"
                @click="form.category_id = cat.id"
              >
                <div 
                  class="transaction-category-icon"
                  :style="{ '--category-accent': cat.color || 'var(--ledger-action)' }"
                >
                  <DynamicIcon :icon="getCategoryEmoji(cat.name, cat.icon)" :size="20" />
                </div>
                <span 
                  class="transaction-category-name"
                >
                  {{ cat.name }}
                </span>
              </button>
            </div>
            <details v-if="duplicateCategoryGroups.length" class="mt-4 rounded-xl bg-[var(--ledger-surface-subtle)] p-3">
              <summary class="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-secondary">
                同名分类 <span :class="uiMutedCaption">展开选择原分类</span>
              </summary>
              <p class="mb-3 text-xs leading-relaxed text-secondary">同名分类仅在此分组，历史记录保持原分类。</p>
              <div v-for="group in duplicateCategoryGroups" :key="group[0]!.name" class="mb-3 last:mb-0">
                <p class="mb-2 text-sm font-semibold">{{ group[0]!.name }} · {{ group.length }} 个分类</p>
                <div class="grid grid-cols-2 gap-2">
                  <button v-for="(category, index) in group" :key="category.id" type="button"
                    :aria-label="`${category.name}，同名分类 ${index + 1}`" :aria-pressed="form.category_id === category.id"
                    class="transaction-choice flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs"
                    @click="form.category_id = category.id">
                    <DynamicIcon :icon="getCategoryEmoji(category.name, category.icon)" :size="18" />
                    <span>{{ category.name }} · {{ index + 1 }}</span>
                    <span v-if="form.category_id === category.id" class="ml-auto">已选</span>
                  </button>
                </div>
              </div>
            </details>
          </div>
          
          <!-- Account Selection -->
          <div class="space-y-4">
            <p v-if="optionFailed('accounts')" role="alert" class="text-sm text-[var(--ledger-warning-text)]">
              账户加载失败，尚不能确认可用账户；当前选择和输入仍保留。
              <button type="button" class="min-h-11 underline" :disabled="retryingOptions || loading" @click="retryOptions">重试账户</button>
            </p>
            <p v-else-if="!loadingInitialData && !sourceAccounts.length" role="status" class="text-sm text-secondary">暂无可用账户，请先添加账户。</p>
            <p v-if="retainedAccount" class="text-sm text-secondary">当前保留原账户；只有主动选择其他账户才会更换，能否保存仍由服务端校验。</p>
            <div>
              <label for="transaction-account" :class="captionClass">
                {{ form.type === 'transfer' ? '转出账户' : '账户' }}
              </label>
              <div class="relative">
                <div :class="fieldPrefixClass">
                  <CreditCard :size="18" />
                </div>
                <select
                  id="transaction-account"
                  name="account_id"
                  v-model="form.account_id"
                  :aria-invalid="fieldError('account_id') || undefined"
                  :aria-describedby="errorDescription('account_id')"
                  :class="selectLeadingClass"
                >
                  <option value="" disabled>请选择账户</option>
                  <option v-for="acc in sourceAccounts" :key="acc.id" :value="acc.id">
                    {{ acc.label }}
                  </option>
                </select>
                <ChevronDown :class="fieldSuffixClass" :size="18" />
              </div>
            </div>

            <!-- Transfer To Account -->
            <div v-if="form.type === 'transfer'" class="animate-in slide-in-from-top-2">
              <label for="transaction-to-account" :class="captionClass">转入账户</label>
              <div class="relative">
                <div :class="fieldPrefixClass">
                  <CreditCard :size="18" />
                </div>
                <select
                  id="transaction-to-account"
                  name="to_account_id"
                  v-model="form.to_account_id"
                  :aria-invalid="fieldError('to_account_id') || undefined"
                  :aria-describedby="errorDescription('to_account_id')"
                  :class="selectLeadingClass"
                >
                  <option value="" disabled>请选择账户</option>
                  <option
                    v-for="acc in destinationAccounts"
                    :key="acc.id"
                    :value="acc.id"
                    :disabled="acc.id === form.account_id"
                  >
                    {{ acc.label }}
                  </option>
                </select>
                <ChevronDown :class="fieldSuffixClass" :size="18" />
              </div>
            </div>
          </div>

          <!-- Family Member -->
          <p v-if="optionFailed('familyMembers')" role="alert" class="text-sm text-[var(--ledger-warning-text)]">
            成员加载失败，已有归属和付款成员仍保留；可继续记账或重试读取。
            <button type="button" class="min-h-11 underline" :disabled="retryingOptions || loading" @click="retryOptions">重试成员</button>
          </p>
          <div v-if="familyMembers.length > 0 || form.member_id || form.paid_by_member_id">
            <label for="transaction-member" :class="captionClass">归属成员</label>
            <div class="relative">
              <div :class="fieldPrefixClass">
                <Users :size="18" />
              </div>
              <select
                id="transaction-member"
                v-model="form.member_id"
                :class="selectLeadingClass"
              >
                <option value="">不指定成员</option>
                <option v-if="form.member_id && !familyMembers.some(member => member.id === form.member_id)" :value="form.member_id">原归属成员（已停用或不可用）</option>
                <option v-for="member in familyMembers" :key="member.id" :value="member.id">
                  {{ member.name }}{{ member.relationship ? ` · ${member.relationship}` : '' }}
                </option>
              </select>
              <ChevronDown :class="fieldSuffixClass" :size="18" />
            </div>
          </div>

          <div v-if="familyMembers.length > 0 || form.member_id || form.paid_by_member_id">
            <label for="transaction-payer" :class="captionClass">付款成员</label>
            <select
              id="transaction-payer"
              v-model="form.paid_by_member_id"
              :class="inputSolidClass"
            >
              <option value="">不指定付款成员</option>
              <option v-if="form.paid_by_member_id && !familyMembers.some(member => member.id === form.paid_by_member_id)" :value="form.paid_by_member_id">原付款成员（已停用或不可用）</option>
              <option v-for="member in familyMembers" :key="member.id" :value="member.id">{{ member.name }}</option>
            </select>
          </div>

          <!-- Tags -->
          <p v-if="optionFailed('tags')" role="alert" class="text-sm text-[var(--ledger-warning-text)]">
            标签加载失败，已选标签仍保留；可继续记账或重试读取。
            <button type="button" class="min-h-11 underline" :disabled="retryingOptions || loading" @click="retryOptions">重试标签</button>
          </p>
          <div v-if="tags.length > 0">
            <label :class="captionClass">
              <TagIcon :size="14" class="inline mr-1" />标签
            </label>
            <div :class="uiWrappingActions">
              <button
                v-for="tag in tags"
                :key="tag.id"
                type="button"
                :aria-pressed="form.tag_names.includes(tag.name)"
                class="transaction-choice inline-flex max-w-full items-center gap-1.5 min-h-11 px-3 py-1.5 rounded-full text-xs font-medium border"
                @click="toggleTag(tag.name)"
              >
                <span class="flex-none" aria-hidden="true"><DynamicIcon :icon="tag.icon || 'label'" :size="14" /></span><span class="min-w-0 break-all text-left">{{ tag.name }}</span>
              </button>
            </div>
          </div>
          
          <!-- Date & Remark -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label for="transaction-date" :class="captionClass">日期</label>
              <div class="relative">
                <div :class="fieldPrefixClass">
                  <Calendar :size="18" />
                </div>
                <input
                  id="transaction-date"
                  name="transaction_date"
                  v-model="form.transaction_date"
                  :aria-invalid="fieldError('transaction_date') || undefined"
                  :aria-describedby="errorDescription('transaction_date')"
                  type="datetime-local"
                  :class="[inputLeadingClass, 'pl-11']"
                />
              </div>
            </div>
            
            <div>
              <label for="transaction-remark" :class="captionClass">备注</label>
              <div class="relative">
                <div :class="fieldPrefixClass">
                  <FileText :size="18" />
                </div>
                <input
                  id="transaction-remark"
                  v-model="form.remark"
                  type="text"
                  placeholder="选填"
                  :class="[inputLeadingClass, 'pl-11']"
                />
              </div>
            </div>
          </div>

          <!-- Attachments -->
          <div v-if="!loadingInitialData && !transactionLoadFailed && savedTransactionId">
            <label :class="captionClass">
              <Paperclip :size="14" class="inline mr-1" />附件
            </label>
            <FileUpload
              :key="dialogGeneration"
              :disabled="loading"
              @uploading-change="attachmentsUploading = $event"
              v-model="form.images"
              category="transactions"
              :ref-id="savedTransactionId || props.editId || ''"
              :max-files="5"
              :draft-files="draftFiles"
              :persist-files="persistDraftFiles"
            />
          </div>
          <div v-else class="text-xs text-secondary">
            保存后可添加附件
          </div>
        </fieldset>
        </div>
        
    </UForm>
    <template #footer>
          <p v-if="draftSaving || draftSaved" role="status" class="w-full text-center text-xs text-secondary">
            {{ draftSaving ? '正在保存草稿…' : '草稿已保存在此浏览器' }}
          </p>
          <button :aria-busy="attachmentsUploading || loading"
            type="submit" form="transaction-form"
            class="finance-button is-primary w-full h-12 font-semibold"
            :disabled="!canAttemptSubmit || loading || attachmentsUploading"
          >
            {{ attachmentsUploading ? '附件上传中…' : loading ? '保存中...' : pendingCreate ? '确认上次记账结果' : '保存记录' }}
          </button>
    </template>
  </AppDialog>
  <AppDialog v-if="visible && discardOpen" title="放弃未保存的修改？" initial-focus="[data-continue-editing]" @close="discardOpen = false">
    <p>可以保留草稿，稍后继续；放弃修改只移除此草稿，不会更改账本。</p>
    <p class="mt-2 text-sm text-secondary">草稿仅保存在此浏览器中。共享设备上的其他人可能读取浏览器存储，清除站点数据会移除草稿。</p>
    <template #footer>
      <button type="button" data-continue-editing :class="buttonSecondaryClass" @click="discardOpen = false">继续编辑</button>
      <button type="button" :class="buttonSecondaryClass" :disabled="draftSaving || !!draftIssue" @click="keepDraftAndClose">保留草稿并关闭</button>
      <button type="button" :class="buttonDangerClass" @click="discardChanges">放弃修改</button>
    </template>
  </AppDialog>
</template>

<style scoped>
.transaction-amount-field { position: relative; }
.transaction-currency { position: absolute; left: 16px; top: 50%; transform: translateY(-50%); color: var(--fp-secondary); font-size: 24px; font-weight: 500; pointer-events: none; }
.transaction-amount-field:focus-within .transaction-currency { color: var(--fp-blue); }
.transaction-amount { appearance: textfield; }
.transaction-amount::-webkit-inner-spin-button,.transaction-amount::-webkit-outer-spin-button { appearance: none; margin: 0; }
.transaction-category { display: flex; min-width: 0; min-height: 76px; flex-direction: column; align-items: center; gap: 6px; padding: 6px 4px; border: 1px solid transparent; border-radius: 12px; color: var(--fp-secondary); }
.transaction-category[aria-pressed="true"] { border-color: var(--ledger-selected-control); background: var(--ledger-selection); color: var(--ledger-selection-text); }
.transaction-category-icon { display: flex; width: 40px; height: 40px; flex: none; align-items: center; justify-content: center; border-radius: 10px; background: color-mix(in srgb, var(--category-accent) 12%, var(--ledger-surface)); color: var(--ledger-text); }
.transaction-category-name { width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; font-size: 12px; line-height: 1.4; font-weight: 500; }
.transaction-choice { border-color: var(--ledger-control-line); background: var(--ledger-surface-subtle); color: var(--ledger-text-secondary); }
.transaction-choice[aria-pressed="true"] { border-color: var(--ledger-selected-control); background: var(--ledger-selection); color: var(--ledger-selection-text); }
.transaction-category:disabled,.transaction-choice:disabled { color: var(--ledger-text-disabled); cursor: default; }
.transaction-category:disabled .transaction-category-icon { background: var(--ledger-surface-subtle); color: var(--ledger-text-disabled); }
@media (prefers-reduced-motion: reduce) { .transaction-category,.transaction-choice { transition: none; } }
@media (hover: hover) and (pointer: fine) {
  .transaction-category:not([aria-pressed="true"]):not(:disabled):hover,.transaction-choice:not([aria-pressed="true"]):not(:disabled):hover { border-color: var(--fp-line); background: var(--fp-soft); }
}
</style>
